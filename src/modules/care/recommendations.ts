/**
 * @fileoverview Рекомендації, список очікування та версії виправлень.
 */

import { sql, type Kysely } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { Actor, Handlers } from '../../app.ts';
import type { Database } from '../../shared/db.ts';
import { conflict, deletionBlocked, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { isVeterinarian, requireAdministrator } from '../access/authorization.ts';
import { localDate, parseDate } from '../appointments/time.ts';
import type { ModuleDeps } from '../deps.ts';
import { authorizeMedicalAccess, findPetForAccess } from '../medical/repository.ts';

type Db = Kysely<Database>;
type Basis = { type: 'appointment' | 'performedProcedure'; id: string };

/** Стан рекомендації (поточний або збережений у версії). */
interface State {
  format: 'У клініці' | 'Вдома';
  text: string;
  guidance: string | null;
  date: string;
  days: number | null;
  basis: Basis | null;
  home: string | null;
}

/**
 * Рядок списку очікування адміністратора не містить авторського тексту рекомендації: система не виділяє
 * «організаційну частину» з клінічного тексту (AC-F-064), тому показує лише факт потреби запису
 * разом з окремим полем «Рекомендація щодо запису».
 */
export const WAITING_NEED_TEXT = 'Потрібен повторний прийом або процедура у клініці';

const PROCEDURE_TYPES = ['щеплення', 'обробка', 'історична процедура'];
const ACTIVE_STATUSES = ['Підтверджено', 'Проведений'] as const;

const bad = (path: string, rule: string) => invalidRequest([{ in: 'body', path: `/${path}`, rule }]);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

const selectRecommendation = (db: Db) =>
  db
    .selectFrom('recommendation')
    .select([
      'id', 'pet_id', 'author_id', 'format', 'recommendation_text', 'booking_guidance', 'relative_days', 'basis_type', 'basis_id',
      'home_instruction', 'canceled', 'cancellation_reason', 'created_at',
      sql<string>`recommended_date::text`.as('recommended_date'),
    ]);

type RecommendationRow = Awaited<ReturnType<ReturnType<typeof selectRecommendation>['executeTakeFirstOrThrow']>>;

const stateOf = (row: RecommendationRow): State => ({
  format: row.format,
  text: row.recommendation_text,
  guidance: row.booking_guidance,
  date: row.recommended_date,
  days: row.relative_days,
  basis: row.basis_type === null || row.basis_id === null ? null : { type: row.basis_type, id: row.basis_id },
  home: row.home_instruction,
});

/** Поля стану, що відповідають формату (відсутні значення не повертаються). */
const stateView = (s: State) => ({
  format: s.format,
  recommendationText: s.text,
  ...(s.guidance === null ? {} : { bookingGuidance: s.guidance }),
  recommendedDate: s.date,
  ...(s.days === null ? {} : { relativeDays: s.days }),
  ...(s.basis === null ? {} : { dateBasis: s.basis }),
  ...(s.home === null ? {} : { homeInstruction: s.home }),
});

async function loadVersions(db: Db, id: string) {
  const rows = await db
    .selectFrom('recommendation_version')
    .select([
      'reason', 'changed_at', 'format', 'recommendation_text', 'booking_guidance', 'relative_days', 'basis_type', 'basis_id', 'home_instruction',
      sql<string>`recommended_date::text`.as('recommended_date'),
    ])
    .where('recommendation_id', '=', id)
    .orderBy('seq')
    .execute();
  return rows.map((v) => ({
    reason: v.reason,
    createdAt: v.changed_at.toISOString(),
    ...stateView({
      format: v.format as State['format'],
      text: v.recommendation_text,
      guidance: v.booking_guidance,
      date: v.recommended_date,
      days: v.relative_days,
      basis: v.basis_type === null || v.basis_id === null ? null : { type: v.basis_type as Basis['type'], id: v.basis_id },
      home: v.home_instruction,
    }),
  }));
}

async function viewOf(db: Db, row: RecommendationRow) {
  return {
    id: row.id,
    petId: row.pet_id,
    authorId: row.author_id,
    ...stateView(stateOf(row)),
    canceled: row.canceled,
    ...(row.cancellation_reason === null ? {} : { cancellationReason: row.cancellation_reason }),
    createdAt: row.created_at.toISOString(),
    versions: await loadVersions(db, row.id),
  };
}

async function findRecommendation(db: Db, id: string, lock = false): Promise<RecommendationRow> {
  if (!isUuid(id)) throw notFound();
  let query = selectRecommendation(db).where('id', '=', id);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

function requireAuthor(actor: Actor, row: { author_id: string }): { id: string } {
  if (!isVeterinarian(actor) || actor.id !== row.author_id) throw forbidden();
  return actor;
}

/** Підстава строку: прийом цієї тварини (місцева дата Europe/Kyiv) або її виконана процедура з відомою датою (ADD-001). */
async function baseDate(db: Db, petId: string, basis: Basis): Promise<Temporal.PlainDate> {
  if (basis.type === 'appointment') {
    const row = await db.selectFrom('appointment').select('starts_at').where('id', '=', basis.id).where('pet_id', '=', petId).executeTakeFirst();
    if (!row) throw bad('dateBasis', 'unknown');
    return localDate(Temporal.Instant.fromEpochMilliseconds(row.starts_at.getTime()));
  }
  const record = await db.selectFrom('medical_record').select(['id', 'record_type']).where('id', '=', basis.id).where('pet_id', '=', petId).executeTakeFirst();
  if (!record || !PROCEDURE_TYPES.includes(record.record_type)) throw bad('dateBasis', 'unknown');
  const version = await db.selectFrom('medical_record_version').select('data').where('record_id', '=', record.id).orderBy('seq', 'desc').limit(1).executeTakeFirst();
  const performed = version?.data.performedDate;
  const parsed = typeof performed === 'string' ? parseDate(performed) : undefined;
  if (!parsed) throw bad('dateBasis', 'unknown_date');
  return parsed;
}

function parseBasis(value: unknown): Basis {
  const candidate = value as { type?: unknown; id?: unknown } | null;
  if (candidate === null || typeof candidate !== 'object') throw bad('dateBasis', 'type');
  if ((candidate.type !== 'appointment' && candidate.type !== 'performedProcedure') || typeof candidate.id !== 'string' || !isUuid(candidate.id)) throw bad('dateBasis', 'invalid');
  return { type: candidate.type, id: candidate.id };
}

/** Відносний строк — ціле від 1 без верхньої межі; дата обчислюється від збереженої дати підстави (REQ-F-067). */
async function relativeTerm(db: Db, petId: string, basisValue: unknown, daysValue: unknown): Promise<Pick<State, 'date' | 'days' | 'basis'>> {
  if (typeof daysValue !== 'number' || !Number.isInteger(daysValue) || daysValue < 1) throw bad('relativeDays', 'range');
  if (basisValue === undefined || basisValue === null) throw bad('dateBasis', 'required');
  const basis = parseBasis(basisValue);
  const base = await baseDate(db, petId, basis);
  try {
    return { date: base.add({ days: daysValue }).toString(), days: daysValue, basis };
  } catch {
    throw bad('relativeDays', 'range');
  }
}

function concreteDate(value: unknown): string {
  const parsed = typeof value === 'string' ? parseDate(value) : undefined;
  if (!parsed) throw bad('recommendedDate', 'date');
  return parsed.toString();
}

const isFormat = (value: unknown): value is State['format'] => value === 'У клініці' || value === 'Вдома';

/** Нова рекомендація: поля мають відповідати формату (REQ-F-066, 067, 072). */
async function stateForCreation(db: Db, petId: string, raw: Record<string, unknown>): Promise<State> {
  if (!isFormat(raw['format'])) throw bad('format', 'enum');
  if (!nonEmpty(raw['recommendationText'])) throw bad('recommendationText', 'required');
  const hasDate = raw['recommendedDate'] !== undefined;
  const hasTerm = raw['relativeDays'] !== undefined || raw['dateBasis'] !== undefined;
  if (raw['format'] === 'Вдома') {
    if (!nonEmpty(raw['homeInstruction'])) throw bad('homeInstruction', 'required');
    if (!hasDate) throw bad('recommendedDate', 'required');
    for (const key of ['bookingGuidance', 'relativeDays', 'dateBasis']) if (raw[key] !== undefined) throw bad(key, 'not_allowed');
    return { format: 'Вдома', text: raw['recommendationText'], guidance: null, date: concreteDate(raw['recommendedDate']), days: null, basis: null, home: raw['homeInstruction'] };
  }
  if (!nonEmpty(raw['bookingGuidance'])) throw bad('bookingGuidance', 'required');
  if (raw['homeInstruction'] !== undefined) throw bad('homeInstruction', 'not_allowed');
  if (hasDate === hasTerm) throw bad('recommendedDate', 'date_or_term');
  const term = hasDate ? { date: concreteDate(raw['recommendedDate']), days: null, basis: null } : await relativeTerm(db, petId, raw['dateBasis'], raw['relativeDays']);
  return { format: 'У клініці', text: raw['recommendationText'], guidance: raw['bookingGuidance'], home: null, ...term };
}

/** Виправлення: незазначені поля зберігаються; поля чужого формату не переносяться; дата не перераховується без явної зміни. */
async function stateForRevision(db: Db, petId: string, current: State, patch: Record<string, unknown>, linkedActive: () => Promise<boolean>): Promise<State> {
  if (patch['format'] !== undefined && !isFormat(patch['format'])) throw bad('format', 'enum');
  const format = (patch['format'] as State['format'] | undefined) ?? current.format;
  const changed = format !== current.format;
  if (changed && (await linkedActive())) throw conflict();
  const next: State = { ...current, format };
  if (patch['recommendationText'] !== undefined) {
    if (!nonEmpty(patch['recommendationText'])) throw bad('recommendationText', 'required');
    next.text = patch['recommendationText'];
  }
  if (format === 'Вдома') {
    for (const key of ['bookingGuidance', 'relativeDays', 'dateBasis']) if (patch[key] !== undefined) throw bad(key, 'not_allowed');
    if (changed) {
      next.guidance = null;
      next.days = null;
      next.basis = null;
      next.home = null;
    }
    if (patch['homeInstruction'] !== undefined) {
      if (!nonEmpty(patch['homeInstruction'])) throw bad('homeInstruction', 'required');
      next.home = patch['homeInstruction'];
    }
    if (next.home === null) throw bad('homeInstruction', 'required');
  } else {
    if (patch['homeInstruction'] !== undefined) throw bad('homeInstruction', 'not_allowed');
    if (changed) {
      next.home = null;
      next.guidance = null;
    }
    if (patch['bookingGuidance'] !== undefined) {
      if (!nonEmpty(patch['bookingGuidance'])) throw bad('bookingGuidance', 'required');
      next.guidance = patch['bookingGuidance'];
    }
    if (next.guidance === null) throw bad('bookingGuidance', 'required');
  }
  const hasTerm = patch['relativeDays'] !== undefined || patch['dateBasis'] !== undefined;
  if (patch['recommendedDate'] !== undefined) {
    if (hasTerm) throw bad('recommendedDate', 'date_or_term');
    next.date = concreteDate(patch['recommendedDate']);
    next.days = null;
    next.basis = null;
  } else if (hasTerm) {
    Object.assign(next, await relativeTerm(db, petId, patch['dateBasis'] ?? current.basis ?? undefined, patch['relativeDays'] ?? current.days ?? undefined));
  }
  return next;
}

const columnsOf = (s: State) => ({
  format: s.format,
  recommendation_text: s.text,
  booking_guidance: s.guidance,
  recommended_date: s.date,
  relative_days: s.days,
  basis_type: s.basis?.type ?? null,
  basis_id: s.basis?.id ?? null,
  home_instruction: s.home,
});

export function createRecommendationHandlers(deps: ModuleDeps): Handlers {
  const { db } = deps;

  const linkedActive = (executor: Db, id: string) => async () =>
    (await executor.selectFrom('appointment').select('id').where('recommendation_id', '=', id).where('status', 'in', [...ACTIVE_STATUSES]).limit(1).executeTakeFirst()) !== undefined;

  return {
    // REQ-F-066, 067, 072: будь-який ветеринар; адміністратор і клієнт — ні
    async createRecommendation(request, reply) {
      const actor = request.actor;
      if (!isVeterinarian(actor)) throw forbidden();
      const raw = (request.submittedBody ?? request.body) as Record<string, unknown>;
      const petId = raw['petId'];
      const pet = typeof petId === 'string' && isUuid(petId) ? await db.selectFrom('pet').select('id').where('id', '=', petId).executeTakeFirst() : undefined;
      if (!pet) throw bad('petId', 'unknown');
      const created = await db.transaction().execute(async (trx) => {
        const state = await stateForCreation(trx, pet.id, raw);
        const row = await trx
          .insertInto('recommendation')
          .values({ pet_id: pet.id, author_id: actor.id, ...columnsOf(state), created_at: deps.clock.now().toString() })
          .returning('id')
          .executeTakeFirstOrThrow();
        return findRecommendation(trx, row.id);
      });
      return reply.status(201).send(await viewOf(db, created));
    },

    // REQ-F-064, 072, 085: власник і ветеринари; адміністратор лише через список очікування
    async listPetRecommendations(request, reply) {
      const { petId } = request.params as { petId: string };
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, petId));
      const rows = await selectRecommendation(db).where('pet_id', '=', petId).orderBy('created_at').orderBy('id').execute();
      return reply.status(200).send({ items: await Promise.all(rows.map((row) => viewOf(db, row))) });
    },

    async getRecommendation(request, reply) {
      const { recommendationId } = request.params as { recommendationId: string };
      const row = await findRecommendation(db, recommendationId);
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, row.pet_id));
      return reply.status(200).send(await viewOf(db, row));
    },

    // REQ-F-066: лише автор, з причиною; попередній стан зберігається як версія
    async reviseRecommendation(request, reply) {
      const { recommendationId } = request.params as { recommendationId: string };
      const patch = (request.submittedBody ?? request.body) as Record<string, unknown>;
      const updated = await db.transaction().execute(async (trx) => {
        const row = await findRecommendation(trx, recommendationId, true);
        requireAuthor(request.actor, row);
        if (!nonEmpty(patch['reason'])) throw bad('reason', 'required');
        const current = stateOf(row);
        const next = await stateForRevision(trx, row.pet_id, current, patch, linkedActive(trx, row.id));
        const last = await trx.selectFrom('recommendation_version').select('seq').where('recommendation_id', '=', row.id).orderBy('seq', 'desc').limit(1).executeTakeFirst();
        await trx
          .insertInto('recommendation_version')
          .values({ recommendation_id: row.id, seq: (last?.seq ?? 0) + 1, reason: patch['reason'], changed_at: deps.clock.now().toString(), ...columnsOf(current) })
          .execute();
        await trx.updateTable('recommendation').set(columnsOf(next)).where('id', '=', row.id).execute();
        return findRecommendation(trx, row.id);
      });
      return reply.status(200).send(await viewOf(db, updated));
    },

    // REQ-F-071: лише автор, з причиною; прийоми не змінюються, список очікування виводиться зі стану
    async cancelRecommendation(request, reply) {
      const { recommendationId } = request.params as { recommendationId: string };
      const { reason } = request.body as { reason: string };
      const updated = await db.transaction().execute(async (trx) => {
        const row = await findRecommendation(trx, recommendationId, true);
        requireAuthor(request.actor, row);
        if (!nonEmpty(reason)) throw bad('reason', 'required');
        // Повторне скасування нічого не змінює: перша причина зберігається.
        if (!row.canceled) await trx.updateTable('recommendation').set({ canceled: true, cancellation_reason: reason }).where('id', '=', row.id).execute();
        return findRecommendation(trx, row.id);
      });
      return reply.status(200).send(await viewOf(db, updated));
    },

    // REQ-F-085, REQ-F-086: помилково створена, нескасована, без версій і прийомів; слід видалення
    async deleteRecommendation(request, reply) {
      const { recommendationId } = request.params as { recommendationId: string };
      const { reason } = request.query as { reason: string };
      const now = deps.clock.now();
      await db.transaction().execute(async (trx) => {
        const row = await findRecommendation(trx, recommendationId, true);
        const author = requireAuthor(request.actor, row);
        const version = await trx.selectFrom('recommendation_version').select('id').where('recommendation_id', '=', row.id).limit(1).executeTakeFirst();
        const appointment = await trx.selectFrom('appointment').select('id').where('recommendation_id', '=', row.id).limit(1).executeTakeFirst();
        const blocking = [...(row.canceled ? ['canceled'] : []), ...(version ? ['revisions'] : []), ...(appointment ? ['appointments'] : [])];
        if (blocking.length > 0) throw deletionBlocked(blocking);
        await trx.insertInto('deletion_trail').values({ object_type: 'recommendation', object_id: row.id, author_id: author.id, deleted_at: now.toString(), reason }).execute();
        await trx.deleteFrom('recommendation').where('id', '=', row.id).execute();
      });
      return reply.status(204).send();
    },

    // REQ-F-064, 068: лише адміністратор; без медичного змісту; стан виводиться з прийомів
    async listAppointmentWaitingRecommendations(request, reply) {
      requireAdministrator(request);
      const rows = await db
        .selectFrom('recommendation as r')
        .innerJoin('pet as p', 'p.id', 'r.pet_id')
        .innerJoin('client_profile as c', 'c.id', 'p.current_owner_id')
        .select(['r.id', 'r.booking_guidance', 'r.relative_days', 'r.basis_type', 'r.basis_id', 'p.name as pet_name', 'c.first_name', 'c.last_name', 'c.phone', sql<string>`r.recommended_date::text`.as('recommended_date')])
        .where('r.format', '=', 'У клініці')
        .where('r.canceled', '=', false)
        // REQ-F-032/033: смерть тварини чи припинення опіки вилучає рекомендацію зі списку; виправлення повертає її.
        .where('p.deceased', '=', false)
        .where('p.ownership_closed', '=', false)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointment as a').select('a.id').whereRef('a.recommendation_id', '=', 'r.id').where('a.status', 'in', [...ACTIVE_STATUSES]))))
        .orderBy('r.recommended_date')
        .orderBy('r.id')
        .execute();
      return reply.status(200).send({
        items: rows.map((r) => ({
          recommendationId: r.id,
          clientName: `${r.first_name} ${r.last_name}`,
          contact: r.phone,
          petName: r.pet_name,
          ...(r.relative_days === null ? { recommendedDate: r.recommended_date } : { relativeDays: r.relative_days, dateBasis: { type: r.basis_type, id: r.basis_id } }),
          recommendationText: WAITING_NEED_TEXT,
          bookingGuidance: r.booking_guidance,
        })),
      });
    },
  };
}
