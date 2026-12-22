/**
 * @fileoverview Направлення: створення, виправлення з причиною, анулювання.
 */

import { sql, type Kysely } from 'kysely';
import type { Actor, Handlers } from '../../app.ts';
import type { Database } from '../../shared/db.ts';
import { conflict, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { parseDate } from '../appointments/time.ts';
import type { ModuleDeps } from '../deps.ts';
import { authorizeMedicalAccess, findPetForAccess } from '../medical/repository.ts';
import { isVeterinarian } from '../access/authorization.ts';

type Db = Kysely<Database>;
type Direction = 'аналіз' | 'обстеження' | 'спеціаліст' | 'зовнішня установа';

const DIRECTIONS: readonly Direction[] = ['аналіз', 'обстеження', 'спеціаліст', 'зовнішня установа'];
const bad = (path: string, rule: string) => invalidRequest([{ in: 'body', path: `/${path}`, rule }]);
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isDirection = (value: unknown): value is Direction => DIRECTIONS.includes(value as Direction);

const selectReferral = (db: Db) =>
  db
    .selectFrom('referral')
    .select(['id', 'pet_id', 'author_id', 'prescribed', 'direction', 'institution', 'appointment_id', 'annulled', 'annulment_reason', sql<string>`issued_date::text`.as('issued_date')]);

type ReferralRow = Awaited<ReturnType<ReturnType<typeof selectReferral>['executeTakeFirstOrThrow']>>;

/** Значення направлення у форматі `ReferralInput` (без відсутніх необов’язкових полів). */
const inputOf = (row: ReferralRow) => ({
  issuedDate: row.issued_date,
  prescribed: row.prescribed,
  direction: row.direction,
  ...(row.institution === null ? {} : { institution: row.institution }),
  ...(row.appointment_id === null ? {} : { appointmentId: row.appointment_id }),
});

async function viewOf(db: Db, row: ReferralRow) {
  const revisions = await db
    .selectFrom('referral_revision')
    .select(['reason', 'changed_at', 'changed_by', 'previous_values'])
    .where('referral_id', '=', row.id)
    .orderBy('seq')
    .execute();
  return {
    id: row.id,
    petId: row.pet_id,
    veterinarianId: row.author_id,
    ...inputOf(row),
    annulled: row.annulled,
    ...(row.annulment_reason === null ? {} : { annulmentReason: row.annulment_reason }),
    revisions: revisions.map((r) => ({ reason: r.reason, changedAt: r.changed_at.toISOString(), changedBy: r.changed_by, previousValues: r.previous_values })),
  };
}

async function findReferral(db: Db, id: string, lock = false): Promise<ReferralRow> {
  if (!isUuid(id)) throw notFound();
  let query = selectReferral(db).where('id', '=', id);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

function requireAuthor(actor: Actor, row: { author_id: string }): { id: string } {
  if (!isVeterinarian(actor) || actor.id !== row.author_id) throw forbidden();
  return actor;
}

const validDate = (value: unknown, path: string): string => {
  const parsed = typeof value === 'string' ? parseDate(value) : undefined;
  if (!parsed) throw bad(path, 'date');
  return parsed.toString();
};

/** Зв’язок із прийомом: прийом має належати цій тварині. */
async function requireOwnAppointment(db: Db, petId: string, value: unknown): Promise<string> {
  const row = typeof value === 'string' && isUuid(value) ? await db.selectFrom('appointment').select('pet_id').where('id', '=', value).executeTakeFirst() : undefined;
  if (row?.pet_id !== petId) throw bad('appointmentId', 'unknown');
  return value as string;
}

export function createReferralHandlers(deps: ModuleDeps): Handlers {
  const { db } = deps;

  return {
    // REQ-F-065: лише ветеринар; рекомендація автоматично не створюється
    async createReferral(request, reply) {
      const actor = request.actor;
      if (!isVeterinarian(actor)) throw forbidden();
      const { petId } = request.params as { petId: string };
      const pet = await findPetForAccess(db, petId);
      const body = (request.submittedBody ?? request.body) as Record<string, unknown>;
      const issuedDate = validDate(body['issuedDate'], 'issuedDate');
      if (!nonEmpty(body['prescribed'])) throw bad('prescribed', 'required');
      if (!isDirection(body['direction'])) throw bad('direction', 'enum');
      if (body['institution'] !== undefined && typeof body['institution'] !== 'string') throw bad('institution', 'type');
      const appointmentId = body['appointmentId'] === undefined ? null : await requireOwnAppointment(db, pet.id, body['appointmentId']);
      const row = await db
        .insertInto('referral')
        .values({
          pet_id: pet.id,
          author_id: actor.id,
          issued_date: issuedDate,
          prescribed: body['prescribed'],
          direction: body['direction'],
          institution: (body['institution'] as string | undefined) ?? null,
          appointment_id: appointmentId,
          created_at: deps.clock.now().toString(),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return reply.status(201).send(await viewOf(db, await findReferral(db, row.id)));
    },

    // REQ-F-084: власник і ветеринари; адміністратор не отримує направлень
    async listPetReferrals(request, reply) {
      const { petId } = request.params as { petId: string };
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, petId));
      const rows = await selectReferral(db).where('pet_id', '=', petId).orderBy('created_at').orderBy('id').execute();
      return reply.status(200).send({ items: await Promise.all(rows.map((row) => viewOf(db, row))) });
    },

    async getReferral(request, reply) {
      const { referralId } = request.params as { referralId: string };
      const row = await findReferral(db, referralId);
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, row.pet_id));
      return reply.status(200).send(await viewOf(db, row));
    },

    // REQ-F-084: лише автор, з причиною; попередні значення — в історії; анульоване не змінюється
    async reviseReferral(request, reply) {
      const { referralId } = request.params as { referralId: string };
      const patch = (request.submittedBody ?? request.body) as Record<string, unknown>;
      const updated = await db.transaction().execute(async (trx) => {
        const row = await findReferral(trx, referralId, true);
        const author = requireAuthor(request.actor, row);
        if (row.annulled) throw conflict();
        if (!nonEmpty(patch['reason'])) throw bad('reason', 'required');
        const changes: Record<string, unknown> = {};
        if (patch['issuedDate'] !== undefined) changes['issued_date'] = validDate(patch['issuedDate'], 'issuedDate');
        if (patch['prescribed'] !== undefined) {
          if (!nonEmpty(patch['prescribed'])) throw bad('prescribed', 'required');
          changes['prescribed'] = patch['prescribed'];
        }
        if (patch['direction'] !== undefined) {
          if (!isDirection(patch['direction'])) throw bad('direction', 'enum');
          changes['direction'] = patch['direction'];
        }
        if (patch['institution'] !== undefined) {
          if (patch['institution'] !== null && typeof patch['institution'] !== 'string') throw bad('institution', 'type');
          changes['institution'] = patch['institution'];
        }
        if (patch['appointmentId'] !== undefined) changes['appointment_id'] = patch['appointmentId'] === null ? null : await requireOwnAppointment(trx, row.pet_id, patch['appointmentId']);
        if (Object.keys(changes).length === 0) throw bad('reason', 'changes_required');
        const last = await trx.selectFrom('referral_revision').select('seq').where('referral_id', '=', row.id).orderBy('seq', 'desc').limit(1).executeTakeFirst();
        await trx
          .insertInto('referral_revision')
          .values({ referral_id: row.id, seq: (last?.seq ?? 0) + 1, reason: patch['reason'], changed_at: deps.clock.now().toString(), changed_by: author.id, previous_values: JSON.stringify(inputOf(row)) })
          .execute();
        await trx.updateTable('referral').set(changes).where('id', '=', row.id).execute();
        return findReferral(trx, row.id);
      });
      return reply.status(200).send(await viewOf(db, updated));
    },

    // REQ-F-084: анулювання — не фізичне видалення; повторне — конфлікт
    async annulReferral(request, reply) {
      const { referralId } = request.params as { referralId: string };
      const { reason } = request.query as { reason: string };
      await db.transaction().execute(async (trx) => {
        const row = await findReferral(trx, referralId, true);
        requireAuthor(request.actor, row);
        if (row.annulled) throw conflict();
        await trx.updateTable('referral').set({ annulled: true, annulment_reason: reason }).where('id', '=', row.id).execute();
      });
      return reply.status(204).send();
    },
  };
}
