/**
 * @fileoverview Об’єднання дубльованих профілів клієнта (ADD-003; REQ-F-087…089).
 */

import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import { isUniqueViolation, type Database } from '../../shared/db.ts';
import { ApiError, conflict, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { endAllClientSessions } from '../access/client-sessions.ts';
import { requireAdministrator } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';

/** Об’єднання дубльованих профілів клієнта (ADD-003; REQ-F-087–089). */
export const identityNotConfirmed = () => new ApiError(409, 'identity_not_confirmed', 'Особу не підтверджено; об’єднання не виконано.');

interface Issue {
  code: string;
  message: string;
}

interface PartyRow {
  id: string;
  first_name: string;
  last_name: string;
  phone: string;
  has_password: boolean;
  merged_into: string | null;
}

const party = (row: PartyRow) => ({
  id: row.id,
  firstName: row.first_name,
  lastName: row.last_name,
  phone: row.phone,
  hasPassword: row.has_password,
  archived: row.merged_into !== null,
});

/** Блокувальний конфлікт: `409` із переліком у `details.conflicts`; код відповіді — код першого конфлікту. */
const conflictsError = (conflicts: Issue[]) =>
  new ApiError(409, conflicts[0]!.code, conflicts[0]!.message, { conflicts });

const staleError = () => new ApiError(409, 'merge_preview_stale', 'Стан профілів змінився після перегляду. Перегляньте наслідки ще раз.');
const verificationError = () => new ApiError(409, 'merge_verification_failed', 'Контрольні перевірки після перенесення не збіглися; об’єднання скасовано.');

/** Кількості об’єктів, що не повинні змінитися через перенесення (REQ-F-088). */
async function scopeCounts(db: Kysely<Database>, petIds: string[], appointmentIds: string[], ownerId: string | null) {
  const scalar = async (query: ReturnType<typeof sql<{ n: string }>>) => Number((await query.execute(db)).rows[0]!.n);
  const inList = (ids: string[]) => sql.join(ids);
  const ownedPet = ownerId === null ? sql`` : sql` AND current_owner_id = ${ownerId}`;
  const ownedAppointment = ownerId === null ? sql`` : sql` AND client_id = ${ownerId}`;
  const ownedWaiting = ownerId === null ? sql`` : sql` AND p.current_owner_id = ${ownerId}`;
  const byPets = async (table: string) =>
    petIds.length === 0 ? 0 : scalar(sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(table)} WHERE pet_id IN (${inList(petIds)})`);
  return {
    pets: petIds.length === 0 ? 0 : await scalar(sql<{ n: string }>`SELECT count(*)::text AS n FROM pet WHERE id IN (${inList(petIds)})${ownedPet}`),
    appointments:
      appointmentIds.length === 0
        ? 0
        : await scalar(sql<{ n: string }>`SELECT count(*)::text AS n FROM appointment WHERE id IN (${inList(appointmentIds)})${ownedAppointment}`),
    medicalRecords: await byPets('medical_record'),
    recommendations: await byPets('recommendation'),
    referrals: await byPets('referral'),
    waiting:
      petIds.length === 0
        ? 0
        : await scalar(
            sql<{ n: string }>`
              SELECT count(*)::text AS n FROM recommendation r JOIN pet p ON p.id = r.pet_id
              WHERE r.pet_id IN (${inList(petIds)}) AND r.format = 'У клініці' AND r.canceled = false${ownedWaiting}
                AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.recommendation_id = r.id AND a.status IN ('Підтверджено', 'Проведений'))`,
          ),
  };
}

/**
 * Наслідки об’єднання профілів і відбиток стану. Лише організаційні дані (REQ-F-054, REQ-F-064).
 * Викликається і для перегляду, і всередині транзакції об’єднання після блокування профілів.
 */
export async function buildMergePreview(db: Kysely<Database>, keptId: string, duplicateId: string) {
  const ids = [...new Set([keptId, duplicateId])];
  const rows = await db
    .selectFrom('client_profile')
    .select(['id', 'first_name', 'last_name', 'phone', 'merged_into', sql<boolean>`password_hash IS NOT NULL`.as('has_password')])
    .where('id', 'in', ids)
    .execute();
  const kept = rows.find((r) => r.id === keptId);
  const duplicate = rows.find((r) => r.id === duplicateId);
  if (!kept || !duplicate) throw notFound();

  const conflicts: Issue[] = [];
  if (keptId === duplicateId) conflicts.push({ code: 'merge_same_profile', message: 'Профіль не можна об’єднати із самим собою.' });
  if (kept.merged_into !== null || duplicate.merged_into !== null) conflicts.push({ code: 'merge_profile_archived', message: 'Один із профілів уже архівовано.' });
  const openRecovery = await db
    .selectFrom('client_access_recovery')
    .select('id')
    .where('client_id', 'in', ids)
    .where('result', '=', 'positive')
    .where('link_used_at', 'is', null)
    .where('revoked_at', 'is', null)
    .limit(1)
    .executeTakeFirst();
  if (openRecovery) conflicts.push({ code: 'merge_access_recovery_open', message: 'Для одного з профілів не завершено особисте відновлення доступу.' });

  const pets = await db
    .selectFrom('pet')
    .select(['id', 'name', 'species', 'deceased', 'ownership_closed'])
    .where('current_owner_id', '=', duplicateId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const keptPets = await db.selectFrom('pet').select(['id', 'name', 'species']).where('current_owner_id', '=', keptId).orderBy('id').execute();
  const appointments = await db.selectFrom('appointment').select(['id', 'status']).where('client_id', '=', duplicateId).orderBy('id').execute();
  const appointmentsByStatus: Record<string, number> = {};
  for (const a of appointments) appointmentsByStatus[a.status] = (appointmentsByStatus[a.status] ?? 0) + 1;

  const recommendations =
    pets.length === 0
      ? []
      : await db
          .selectFrom('recommendation as r')
          .innerJoin('pet as p', 'p.id', 'r.pet_id')
          .select([
            'r.id',
            'r.pet_id',
            'p.name as pet_name',
            'r.booking_guidance',
            'r.relative_days',
            sql<string>`r.recommended_date::text`.as('recommended_date'),
            sql<boolean>`EXISTS (SELECT 1 FROM appointment a WHERE a.recommendation_id = r.id AND a.status IN ('Підтверджено', 'Проведений'))`.as('linked'),
          ])
          .where('r.pet_id', 'in', pets.map((p) => p.id))
          .where('r.format', '=', 'У клініці')
          .where('r.canceled', '=', false)
          .orderBy('r.recommended_date')
          .orderBy('r.id')
          .execute();

  const warnings: Issue[] = [];
  if (duplicate.has_password && !kept.has_password) {
    warnings.push({ code: 'kept_without_access', message: 'У залишуваного профілю немає пароля: пароль профілю-дубля не переноситься, потрібне нове запрошення.' });
  }
  const sameCard = (a: { name: string; species: string }, b: { name: string; species: string }) =>
    a.name.toLowerCase() === b.name.toLowerCase() && a.species.toLowerCase() === b.species.toLowerCase();
  if (pets.some((p) => keptPets.some((k) => sameCard(p, k)))) {
    warnings.push({ code: 'possible_duplicate_pets', message: 'У профілях є картки з однаковою кличкою й видом; картки не об’єднуються.' });
  }
  if (recommendations.some((r) => r.linked)) {
    warnings.push({ code: 'waiting_list_with_appointment', message: 'Для частини рекомендацій уже є прийом; зв’язок зберігається.' });
  }

  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        kept: [kept.id, kept.has_password, kept.merged_into],
        duplicate: [duplicate.id, duplicate.has_password, duplicate.merged_into],
        recovery: openRecovery !== undefined,
        pets: pets.map((p) => [p.id, p.deceased, p.ownership_closed]),
        keptPets: keptPets.map((p) => p.id),
        appointments: appointments.map((a) => [a.id, a.status]),
        recommendations: recommendations.map((r) => [r.id, r.linked]),
      }),
      'utf8',
    )
    .digest('hex');

  return {
    petIds: pets.map((p) => p.id),
    appointmentIds: appointments.map((a) => a.id),
    conflicts,
    hasPassword: { kept: kept.has_password, duplicate: duplicate.has_password },
    body: {
      keptClient: party(kept),
      duplicateClient: party(duplicate),
      pets: pets.map((p) => ({ id: p.id, name: p.name, species: p.species, deceased: p.deceased, ownershipClosed: p.ownership_closed })),
      appointmentsByStatus,
      waitingListItems: recommendations.map((r) => ({
        recommendationId: r.id,
        petId: r.pet_id,
        petName: r.pet_name,
        recommendedDate: r.relative_days === null ? r.recommended_date : null,
        relativeDays: r.relative_days,
        bookingGuidance: r.booking_guidance,
        hasLinkedAppointment: r.linked,
      })),
      conflicts,
      warnings,
      previewDigest: digest,
    },
  };
}

interface MergeBody {
  duplicateClientId: string;
  reason: string;
  documentCheckResult: 'positive' | 'negative';
  confirmIrreversible?: boolean;
  previewDigest: string;
  idempotencyKey: string;
}

export function createClientMergeHandlers(deps: ModuleDeps): Handlers {
  const resultOf = (row: { kept_client_id: string; duplicate_client_id: string; moved_pets: number; moved_appointments: number; recorded_at: Date }) => ({
    keptClientId: row.kept_client_id,
    duplicateClientId: row.duplicate_client_id,
    mergedAt: row.recorded_at.toISOString(),
    movedPets: row.moved_pets,
    movedAppointments: row.moved_appointments,
  });

  return {
    // REQ-F-088: лише адміністратор; дані й слід не змінюються
    async previewClientMerge(request, reply) {
      requireAdministrator(request);
      const { clientId } = request.params as { clientId: string };
      const { duplicateClientId } = request.query as { duplicateClientId: string };
      if (!isUuid(clientId) || !isUuid(duplicateClientId)) throw notFound();
      const { body } = await buildMergePreview(deps.db, clientId, duplicateClientId);
      return reply.status(200).send(body);
    },

    // REQ-F-087, REQ-F-088, REQ-F-089: одна транзакція; профілі блокуються в порядку ідентифікаторів
    async mergeClientProfiles(request, reply) {
      const admin = requireAdministrator(request);
      const { clientId } = request.params as { clientId: string };
      const body = request.body as MergeBody;
      if (body.reason.trim().length === 0) throw invalidRequest([{ in: 'body', path: '/reason', rule: 'required' }]);
      if (!isUuid(clientId) || !isUuid(body.duplicateClientId)) throw notFound();

      const stored = () =>
        deps.db
          .selectFrom('client_merge')
          .selectAll()
          .where('administrator_id', '=', admin.id)
          .where('idempotency_key', '=', body.idempotencyKey)
          .executeTakeFirst();
      // Повтор тієї самої спроби повертає збережений результат (REQ-F-042); той самий ключ з іншими даними — конфлікт.
      const replay = async (row: NonNullable<Awaited<ReturnType<typeof stored>>>) => {
        if (row.kept_client_id !== clientId || row.duplicate_client_id !== body.duplicateClientId) throw conflict();
        if (row.document_check_result === 'negative') throw identityNotConfirmed();
        return reply.status(200).send(resultOf(row));
      };
      const existing = await stored();
      if (existing) return replay(existing);

      const now = deps.clock.now();
      try {
        const outcome = await deps.db.transaction().execute(async (trx) => {
          // Порядок блокування однаковий для всіх запитів: перехресні об’єднання не створюють тупика.
          const locked = await trx
            .selectFrom('client_profile')
            .select('id')
            .where('id', 'in', [...new Set([clientId, body.duplicateClientId])])
            .orderBy('id')
            .forUpdate()
            .execute();
          if (locked.length !== new Set([clientId, body.duplicateClientId]).size) throw notFound();

          const preview = await buildMergePreview(trx, clientId, body.duplicateClientId);
          if (preview.conflicts.length > 0) throw conflictsError(preview.conflicts);

          const base = {
            kept_client_id: clientId,
            duplicate_client_id: body.duplicateClientId,
            administrator_id: admin.id,
            reason: body.reason,
            idempotency_key: body.idempotencyKey,
            recorded_at: now.toString(),
          };
          // Негативна перевірка документа: зберігається лише факт результату (за зразком REQ-F-009).
          if (body.documentCheckResult === 'negative') {
            await trx.insertInto('client_merge').values({ ...base, document_check_result: 'negative' }).execute();
            return { negative: true as const };
          }

          if (body.confirmIrreversible !== true) throw invalidRequest([{ in: 'body', path: '/confirmIrreversible', rule: 'required' }]);
          if (body.previewDigest !== preview.body.previewDigest) throw staleError();

          const before = await scopeCounts(trx, preview.petIds, preview.appointmentIds, null);
          const movedPets = await trx
            .updateTable('pet')
            .set({ current_owner_id: clientId })
            .where('current_owner_id', '=', body.duplicateClientId)
            .returning('id')
            .execute();
          const movedAppointments = await trx
            .updateTable('appointment')
            .set({ client_id: clientId })
            .where('client_id', '=', body.duplicateClientId)
            .returning('id')
            .execute();
          const after = await scopeCounts(trx, preview.petIds, preview.appointmentIds, clientId);
          if (JSON.stringify(before) !== JSON.stringify(after) || movedPets.length !== preview.petIds.length || movedAppointments.length !== preview.appointmentIds.length) {
            request.log.error({ before, after }, 'merge verification failed');
            throw verificationError();
          }

          // Архівація: рядок профілю не видаляється; сеанси, посилання й коди анулюються.
          await trx.updateTable('client_profile').set({ merged_into: clientId }).where('id', '=', body.duplicateClientId).execute();
          await endAllClientSessions(trx, body.duplicateClientId, now);
          await trx
            .updateTable('client_invitation')
            .set({ revoked_at: now.toString() })
            .where('client_id', '=', body.duplicateClientId)
            .where('used_at', 'is', null)
            .where('revoked_at', 'is', null)
            .execute();
          await trx
            .updateTable('sms_code')
            .set({ revoked_at: now.toString() })
            .where('subject', '=', body.duplicateClientId)
            .where('used_at', 'is', null)
            .where('revoked_at', 'is', null)
            .execute();

          const merge = await trx
            .insertInto('client_merge')
            .values({ ...base, document_check_result: 'positive', moved_pets: movedPets.length, moved_appointments: movedAppointments.length })
            .returning(['id', 'kept_client_id', 'duplicate_client_id', 'moved_pets', 'moved_appointments', 'recorded_at'])
            .executeTakeFirstOrThrow();
          const items = [
            ...movedPets.map((p) => ({ merge_id: merge.id, object_type: 'pet' as const, object_id: p.id })),
            ...movedAppointments.map((a) => ({ merge_id: merge.id, object_type: 'appointment' as const, object_id: a.id })),
          ];
          if (items.length > 0) await trx.insertInto('client_merge_item').values(items).execute();
          return { negative: false as const, result: resultOf({ ...merge, recorded_at: toDate(now) }) };
        });
        if (outcome.negative) throw identityNotConfirmed();
        return reply.status(200).send(outcome.result);
      } catch (error) {
        // Той самий ключ одночасно двічі: друга спроба повертає збережений результат.
        if (isUniqueViolation(error)) {
          const row = await stored();
          if (row) return replay(row);
          throw conflict();
        }
        throw error;
      }
    },
  };
}
