/**
 * @fileoverview Бронювання, перенесення й скасування прийомів (REQ-F-036…045).
 */

import type { Kysely, Selectable } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { Actor, Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import { isExclusionViolation, isUniqueViolation, type AppointmentTable, type Database } from '../../shared/db.ts';
import { clientArchived, conflict, deletionBlocked, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { isAdministrator, isVeterinarian, requireAdministrator } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { requireEventChronology } from './chronology.ts';
import { loadSchedule } from './schedules.ts';
import { loadStatusHistory, recordStatusChange } from './status-history.ts';
import { SLOT_MS, localDate, parseInstant, slotStartsOf, toLocalIso } from './time.ts';

type Db = Kysely<Database>;
export type AppointmentRow = Selectable<AppointmentTable>;

export const COLUMNS = ['id', 'client_id', 'pet_id', 'veterinarian_id', 'starts_at', 'ends_at', 'status', 'created_by_type', 'created_by_id', 'idempotency_key', 'recommendation_id', 'cancellation_reason', 'created_at'] as const;

interface CreateBody {
  clientId: string;
  petId: string;
  veterinarianId: string;
  startsAt: string;
  idempotencyKey: string;
  recommendationId?: string;
  historical?: boolean;
  sameDayEventConfirmation?: { reason: string };
}

const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Прийом без службових полів; медичних полів F04 не містить (REQ-F-064). */
function toView(row: AppointmentRow) {
  return {
    id: row.id,
    clientId: row.client_id,
    petId: row.pet_id,
    veterinarianId: row.veterinarian_id,
    startsAt: toLocalIso(toInstant(row.starts_at)),
    endsAt: toLocalIso(toInstant(row.ends_at)),
    status: row.status,
    recommendationId: row.recommendation_id,
    ...(row.cancellation_reason === null ? {} : { cancellationReason: row.cancellation_reason }),
  };
}

/** Прийоми з історією статусів (REQ-F-049). */
export async function toViews(db: Db, rows: AppointmentRow[]) {
  const history = await loadStatusHistory(db, rows.map((r) => r.id));
  return rows.map((row) => ({ ...toView(row), statusHistory: history.get(row.id) ?? [] }));
}

/**
 * @param lock - блокувати рядок до кінця транзакції (`FOR UPDATE`).
 * @throws {@link ApiError} `404`, якщо прийому немає.
 */
export async function findAppointment(db: Db, id: string, lock = false): Promise<AppointmentRow> {
  if (!isUuid(id)) throw notFound();
  let query = db.selectFrom('appointment').select(COLUMNS).where('id', '=', id);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

/** Прийом бачать власник-клієнт, адміністратор і призначений лікар (REQ-NF-015). */
function authorizeView(actor: Actor, row: AppointmentRow): void {
  if (isAdministrator(actor) || (isVeterinarian(actor) && actor.id === row.veterinarian_id)) return;
  if (actor.type === 'client' && actor.id === row.client_id) return;
  throw forbidden();
}

/** Бронюванням керують лише власник-клієнт і адміністратор; ветеринар — ні (REQ-F-039, REQ-F-043, REQ-F-045). */
function authorizeBooking(actor: Actor, row: AppointmentRow): void {
  if (isAdministrator(actor)) return;
  if (actor.type === 'client' && actor.id === row.client_id) return;
  throw forbidden();
}

/** Лікар для запису: існує, є ветеринаром; блокування розв’язується окремо. З `FOR SHARE` не пропускає зміну блокування. */
export async function loadVeterinarian(trx: Db, id: string) {
  if (!isUuid(id)) return undefined;
  const vet = await trx.selectFrom('staff_account').select(['id', 'role', 'blocked']).where('id', '=', id).forShare().executeTakeFirst();
  return vet?.role === 'veterinarian' ? vet : undefined;
}

/** Початок доступний для звичайного запису: майбутній, на сітці розкладу лікаря (REQ-F-037, REQ-F-040, REQ-NF-003). */
async function requireBookableStart(trx: Db, veterinarianId: string, start: Temporal.Instant, now: Temporal.Instant): Promise<void> {
  const invalid = (rule: string) => invalidRequest([{ in: 'body', path: '/startsAt', rule }]);
  if (Temporal.Instant.compare(start, now) <= 0) throw invalid('future');
  const intervals = await loadSchedule(trx, veterinarianId, localDate(start), 'share');
  if (!intervals) throw invalid('schedule');
  if (!slotStartsOf(intervals).some((slot) => slot.epochMilliseconds === start.epochMilliseconds)) throw invalid('slot');
}

/**
 * Рекомендація для запису (REQ-F-069, 071, 072): існує, належить цій тварині й має формат «У клініці»; скасована — конфлікт.
 * `FOR SHARE` не пропускає одночасне скасування чи виправлення; єдиність активного прийому за рекомендацією
 * гарантує частковий унікальний індекс БД.
 */
export async function requireRecommendation(trx: Db, recommendationId: string | undefined, petId: string): Promise<void> {
  if (recommendationId === undefined) return;
  const invalid = () => invalidRequest([{ in: 'body', path: '/recommendationId', rule: 'unknown' }]);
  if (!isUuid(recommendationId)) throw invalid();
  const rec = await trx.selectFrom('recommendation').select(['pet_id', 'format', 'canceled']).where('id', '=', recommendationId).forShare().executeTakeFirst();
  if (!rec || rec.pet_id !== petId || rec.format !== 'У клініці') throw invalid();
  if (rec.canceled) throw conflict();
}

export function createAppointmentHandlers(deps: ModuleDeps): Handlers {
  const findByKey = (db: Db, type: 'client' | 'staff', id: string, key: string) =>
    db.selectFrom('appointment').select(COLUMNS).where('created_by_type', '=', type).where('created_by_id', '=', id).where('idempotency_key', '=', key).executeTakeFirst();

  return {
    // REQ-F-039–042: клієнт для власної тварини або адміністратор для клієнта; повтор — той самий запис
    async createAppointment(request, reply) {
      const actor = request.actor;
      if (actor.type === 'anonymous' || isVeterinarian(actor)) throw forbidden();
      const body = request.body as CreateBody;
      // REQ-F-051: історичний прийом вносить лише адміністратор; такий запит клієнта відхиляється.
      const historical = body.historical === true;
      if (historical && actor.type !== 'staff') throw forbidden();
      const confirmation = body.sameDayEventConfirmation?.reason;
      if (confirmation !== undefined && confirmation.trim().length === 0) throw invalidRequest([{ in: 'body', path: '/sameDayEventConfirmation/reason', rule: 'required' }]);
      if (actor.type === 'client') {
        if (body.clientId !== actor.id) throw forbidden();
      } else if (!isUuid(body.clientId)) {
        throw invalidRequest([{ in: 'body', path: '/clientId', rule: 'format' }]);
      }
      const start = parseInstant(body.startsAt);
      if (!start) throw invalidRequest([{ in: 'body', path: '/startsAt', rule: 'format' }]);

      const sameAttempt = (row: AppointmentRow) =>
        row.client_id === body.clientId && row.pet_id === body.petId && row.veterinarian_id === body.veterinarianId && row.starts_at.getTime() === start.epochMilliseconds && row.recommendation_id === (body.recommendationId ?? null);
      // Повтор тієї самої спроби повертає наявний запис; той самий ключ з іншими даними — конфлікт (REQ-F-042).
      const replay = async (row: AppointmentRow) => {
        if (!sameAttempt(row)) throw conflict();
        return reply.status(200).send((await toViews(deps.db, [row]))[0]);
      };
      const existing = await findByKey(deps.db, actor.type, actor.id, body.idempotencyKey);
      if (existing) return replay(existing);

      const now = deps.clock.now();
      try {
        const created = await deps.db.transaction().execute(async (trx) => {
          // Архівний профіль після об’єднання не може бути клієнтом прийому; `FOR SHARE` упорядковує запис з об’єднанням (REQ-F-089).
          const owner = await trx.selectFrom('client_profile').select('merged_into').where('id', '=', body.clientId).forShare().executeTakeFirst();
          if (owner?.merged_into) throw clientArchived();
          const pet = isUuid(body.petId) ? await trx.selectFrom('pet').select(['id', 'current_owner_id', 'deceased', 'ownership_closed']).where('id', '=', body.petId).forShare().executeTakeFirst() : undefined;
          if (!pet) throw invalidRequest([{ in: 'body', path: '/petId', rule: 'unknown' }]);
          if (actor.type === 'client' && pet.current_owner_id !== actor.id) throw forbidden();
          if (pet.current_owner_id !== body.clientId) throw invalidRequest([{ in: 'body', path: '/petId', rule: 'client_mismatch' }]);
          // REQ-F-031/032: після смерті чи припинення опіки запис недоступний; `FOR SHARE` упорядковує запис і позначку.
          if (!historical && (pet.deceased || pet.ownership_closed)) throw conflict();
          const vet = await loadVeterinarian(trx, body.veterinarianId);
          if (!vet) throw invalidRequest([{ in: 'body', path: '/veterinarianId', rule: 'unknown' }]);
          await requireRecommendation(trx, body.recommendationId, pet.id);
          if (historical) {
            // REQ-F-051–053: минулий час поза розкладом, без обмеження давності й незалежно від блокування лікаря;
            // хронологія щодо смерті й припинення опіки; накладання відхиляє EXCLUDE-обмеження БД.
            const end = start.add({ milliseconds: SLOT_MS });
            if (Temporal.Instant.compare(end, now) > 0) throw invalidRequest([{ in: 'body', path: '/startsAt', rule: 'past' }]);
            await requireEventChronology(trx, pet.id, start, end, confirmation !== undefined);
          } else {
            await requireBookableStart(trx, vet.id, start, now);
            // REQ-F-015: заблокований лікар недоступний для нових записів.
            if (vet.blocked) throw conflict();
          }
          // Неперетин лікаря й тварини гарантують EXCLUDE-обмеження БД (REQ-F-041).
          return trx
            .insertInto('appointment')
            .values({
              client_id: body.clientId,
              pet_id: pet.id,
              veterinarian_id: vet.id,
              starts_at: start.toString(),
              ends_at: start.add({ milliseconds: SLOT_MS }).toString(),
              created_by_type: actor.type,
              created_by_id: actor.id,
              idempotency_key: body.idempotencyKey,
              recommendation_id: body.recommendationId ?? null,
              created_at: now.toString(),
            })
            .returning(COLUMNS)
            .executeTakeFirstOrThrow();
        });
        return reply.status(201).send((await toViews(deps.db, [created]))[0]);
      } catch (error) {
        if (!isUniqueViolation(error) && !isExclusionViolation(error)) throw error;
        // Одночасний повтор тієї самої спроби: перший запис уже збережено.
        const repeat = await findByKey(deps.db, actor.type, actor.id, body.idempotencyKey);
        if (repeat) return replay(repeat);
        throw conflict();
      }
    },

    // REQ-F-039, REQ-NF-015: клієнт — власні, ветеринар — призначені, адміністратор — усі
    async listAppointments(request, reply) {
      const actor = request.actor;
      const query = request.query as { petId?: string; clientId?: string; from?: string; to?: string };
      let from: Temporal.Instant | undefined;
      let to: Temporal.Instant | undefined;
      for (const [name, value] of [['from', query.from], ['to', query.to]] as const) {
        if (value === undefined) continue;
        const instant = parseInstant(value);
        if (!instant) throw invalidRequest([{ in: 'query', path: `/${name}`, rule: 'format' }]);
        if (name === 'from') from = instant;
        else to = instant;
      }
      let select = deps.db.selectFrom('appointment').select(COLUMNS);
      if (actor.type === 'client') {
        if (query.clientId !== undefined && query.clientId !== actor.id) throw forbidden();
        if (query.petId !== undefined) {
          const pet = isUuid(query.petId) ? await deps.db.selectFrom('pet').select('current_owner_id').where('id', '=', query.petId).executeTakeFirst() : undefined;
          if (pet?.current_owner_id !== actor.id) throw forbidden();
        }
        select = select.where('client_id', '=', actor.id);
      } else if (actor.type === 'staff') {
        for (const [name, value] of [['petId', query.petId], ['clientId', query.clientId]] as const) {
          if (value !== undefined && !isUuid(value)) throw invalidRequest([{ in: 'query', path: `/${name}`, rule: 'format' }]);
        }
        if (actor.role === 'veterinarian') select = select.where('veterinarian_id', '=', actor.id);
        if (query.clientId !== undefined) select = select.where('client_id', '=', query.clientId);
      } else {
        throw forbidden();
      }
      if (query.petId !== undefined) select = select.where('pet_id', '=', query.petId);
      if (from) select = select.where('starts_at', '>=', toDate(from));
      if (to) select = select.where('starts_at', '<', toDate(to));
      const rows = await select.orderBy('starts_at').orderBy('id').execute();
      return reply.status(200).send({ items: await toViews(deps.db, rows) });
    },

    async getAppointment(request, reply) {
      const { appointmentId } = request.params as { appointmentId: string };
      const row = await findAppointment(deps.db, appointmentId);
      authorizeView(request.actor, row);
      return reply.status(200).send((await toViews(deps.db, [row]))[0]);
    },

    // REQ-F-043, REQ-F-044: до початку, на майбутній доступний час; новий час займається атомарно
    async rescheduleAppointment(request, reply) {
      const actor = request.actor;
      const { appointmentId } = request.params as { appointmentId: string };
      const body = request.body as { veterinarianId: string; startsAt: string };
      if (actor.type === 'anonymous' || isVeterinarian(actor)) throw forbidden();
      const now = deps.clock.now();
      try {
        const updated = await deps.db.transaction().execute(async (trx) => {
          const row = await findAppointment(trx, appointmentId, true);
          authorizeBooking(actor, row);
          // Перенесення після початку чи скасованого прийому — конфлікт стану (REQ-F-043).
          if (row.status !== 'Підтверджено' || row.starts_at.getTime() <= now.epochMilliseconds) throw conflict();
          const start = parseInstant(body.startsAt);
          if (!start) throw invalidRequest([{ in: 'body', path: '/startsAt', rule: 'format' }]);
          const vet = await loadVeterinarian(trx, body.veterinarianId);
          if (!vet) throw invalidRequest([{ in: 'body', path: '/veterinarianId', rule: 'unknown' }]);
          // REQ-F-044: за наявності медичного запису прийому лікаря змінювати не можна.
          if (vet.id !== row.veterinarian_id) {
            const record = await trx.selectFrom('medical_record').select('id').where('appointment_id', '=', row.id).limit(1).executeTakeFirst();
            if (record) throw conflict();
          }
          await requireBookableStart(trx, vet.id, start, now);
          if (vet.blocked) throw conflict();
          return trx
            .updateTable('appointment')
            .set({ veterinarian_id: vet.id, starts_at: start.toString(), ends_at: start.add({ milliseconds: SLOT_MS }).toString() })
            .where('id', '=', row.id)
            .returning(COLUMNS)
            .executeTakeFirstOrThrow();
        });
        return reply.status(200).send((await toViews(deps.db, [updated]))[0]);
      } catch (error) {
        // Новий час зайнятий лікарем або твариною: прийом лишається без змін.
        if (isExclusionViolation(error)) throw conflict();
        throw error;
      }
    },

    // REQ-F-045: до початку; правила повернення рекомендації — з F06
    async cancelAppointment(request, reply) {
      const actor = request.actor;
      const { appointmentId } = request.params as { appointmentId: string };
      if (actor.type === 'anonymous' || isVeterinarian(actor)) throw forbidden();
      const now = deps.clock.now();
      const updated = await deps.db.transaction().execute(async (trx) => {
        // Блокування рядка: одночасні скасування дають один успіх.
        const row = await findAppointment(trx, appointmentId, true);
        authorizeBooking(actor, row);
        if (row.status !== 'Підтверджено' || row.starts_at.getTime() <= now.epochMilliseconds) throw conflict();
        await recordStatusChange(trx, { appointmentId: row.id, previous: row.status, next: 'Скасований', by: actor.id, at: now });
        return trx.updateTable('appointment').set({ status: 'Скасований' }).where('id', '=', row.id).returning(COLUMNS).executeTakeFirstOrThrow();
      });
      return reply.status(200).send((await toViews(deps.db, [updated]))[0]);
    },

    // REQ-F-082, REQ-F-086: лише адміністраторський підтверджений прийом без початку; слід видалення
    async deleteAppointment(request, reply) {
      const actor = requireAdministrator(request);
      const { appointmentId } = request.params as { appointmentId: string };
      const { reason } = request.query as { reason: string };
      const now = deps.clock.now();
      await deps.db.transaction().execute(async (trx) => {
        const row = await findAppointment(trx, appointmentId, true);
        const record = await trx.selectFrom('medical_record').select('id').where('appointment_id', '=', row.id).limit(1).executeTakeFirst();
        const history = await trx.selectFrom('appointment_status_history').select('seq').where('appointment_id', '=', row.id).limit(1).executeTakeFirst();
        const blocking = [
          ...(row.created_by_type === 'client' ? ['created_by_client'] : []),
          ...(row.status !== 'Підтверджено' ? ['status'] : []),
          ...(row.starts_at.getTime() <= now.epochMilliseconds ? ['started'] : []),
          ...(record ? ['medical_record'] : []),
          ...(history ? ['status_history'] : []),
        ];
        if (blocking.length > 0) throw deletionBlocked(blocking);
        await trx
          .insertInto('deletion_trail')
          .values({ object_type: 'appointment', object_id: row.id, author_id: actor.id, deleted_at: now.toString(), reason })
          .execute();
        await trx.deleteFrom('appointment').where('id', '=', row.id).execute();
      });
      return reply.status(204).send();
    },
  };
}
