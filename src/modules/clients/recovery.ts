/**
 * @fileoverview Відновлення доступу клієнта за участю адміністратора (REQ-F-009).
 */

import type { Temporal } from '@js-temporal/polyfill';
import type { Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import { isUniqueViolation, type Database } from '../../shared/db.ts';
import { ApiError, clientArchived, invalidRequest, linkInvalid, notFound } from '../../shared/errors.ts';
import { isUuid, requirePassword, requirePhone } from '../../shared/input.ts';
import { hashPassword } from '../../shared/passwords.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import { requireAdministrator } from '../access/authorization.ts';
import { endAllClientSessions } from '../access/client-sessions.ts';
import { claimCodeRequest, codeRequested, consumeCode, issueCode, verifyCode } from '../access/sms-codes.ts';
import type { ModuleDeps } from '../deps.ts';
import { phoneTaken } from './profiles.ts';

/** REQ-F-009: посилання діє 24 години від створення; підтвердження номера — до тієї самої межі. */
export const RECOVERY_LINK_TTL = { hours: 24 } as const;
const REVIEW_FIELDS = ['clientId', 'result'];

const phoneNotConfirmed = () => new ApiError(409, 'phone_not_confirmed', 'Спершу підтвердьте новий номер кодом із SMS.');

type RecoveryRow = {
  id: string;
  client_id: string;
  administrator_id: string;
  result: 'positive' | 'negative';
  reviewed_at: Date;
  link_expires_at: Date | null;
  confirmed_phone: string | null;
};
const RECOVERY_COLUMNS = ['id', 'client_id', 'administrator_id', 'result', 'reviewed_at', 'link_expires_at', 'confirmed_phone'] as const;

/** Результат перевірки у форматі `RecoveryReview` (без токена посилання). */
function toReview(row: RecoveryRow) {
  return {
    id: row.id,
    clientId: row.client_id,
    administratorId: row.administrator_id,
    result: row.result,
    reviewedAt: row.reviewed_at.toISOString(),
    ...(row.confirmed_phone ? { newPhone: row.confirmed_phone } : {}),
    ...(row.link_expires_at ? { passwordLinkExpiresAt: row.link_expires_at.toISOString() } : {}),
  };
}

/**
 * Чинна операція за ідентифікатором і токеном посилання: позитивна, не використана,
 * не замінена новим посиланням, строк не завершився. Інакше `404` (немає операції) або `410`.
 */
async function openRecovery(db: Kysely<Database>, recoveryId: string, token: string, now: Temporal.Instant, lock = false): Promise<RecoveryRow> {
  if (!isUuid(recoveryId)) throw notFound();
  let query = db
    .selectFrom('client_access_recovery')
    .select([...RECOVERY_COLUMNS, 'link_token_hash', 'link_used_at', 'revoked_at'])
    .where('id', '=', recoveryId);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) throw notFound();
  const valid =
    row.result === 'positive' &&
    row.link_token_hash === hashSecretToken(token) &&
    row.link_used_at === null &&
    row.revoked_at === null &&
    row.link_expires_at !== null &&
    row.link_expires_at > toDate(now);
  if (!valid) throw linkInvalid();
  return row;
}

export function createRecoveryHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-009: адміністратор фіксує результат особистої перевірки; реквізити документа не приймаються
    async recordClientAccessRecoveryReview(request, reply) {
      const actor = requireAdministrator(request);
      const body = request.body as Record<string, unknown>;
      const extra = Object.keys(body).find((key) => !REVIEW_FIELDS.includes(key));
      if (extra !== undefined) throw invalidRequest([{ in: 'body', path: `/${extra}`, rule: 'not_stored' }]);
      const clientId = body['clientId'] as string;
      const result = body['result'] as 'positive' | 'negative';
      // Контракт не декларує 404: неіснуючий профіль — некоректний запит.
      const unknownClient = () => invalidRequest([{ in: 'body', path: '/clientId', rule: 'exists' }]);
      if (!isUuid(clientId)) throw unknownClient();
      const now = deps.clock.now();
      const token = result === 'positive' ? newSecretToken() : undefined;
      const row = await deps.db.transaction().execute(async (trx) => {
        const client = await trx.selectFrom('client_profile').select(['id', 'merged_into']).where('id', '=', clientId).forUpdate().executeTakeFirst();
        if (!client) throw unknownClient();
        if (client.merged_into !== null) throw clientArchived();
        if (token !== undefined) {
          // Нове посилання скасовує попередню незавершену операцію разом із її підтвердженням номера.
          await trx
            .updateTable('client_access_recovery')
            .set({ revoked_at: now.toString() })
            .where('client_id', '=', clientId)
            .where('result', '=', 'positive')
            .where('link_used_at', 'is', null)
            .where('revoked_at', 'is', null)
            .execute();
        }
        return trx
          .insertInto('client_access_recovery')
          .values({
            client_id: clientId,
            administrator_id: actor.id,
            result,
            reviewed_at: now.toString(),
            link_token_hash: token === undefined ? null : hashSecretToken(token),
            link_expires_at: token === undefined ? null : now.add(RECOVERY_LINK_TTL).toString(),
          })
          .returning(RECOVERY_COLUMNS)
          .executeTakeFirstOrThrow();
      });
      return reply.status(201).send({ ...toReview(row), ...(token === undefined ? {} : { passwordLinkToken: token }) });
    },

    // REQ-F-009, REQ-F-006: код на новий номер у межах цієї операції; повтор замінює лише код
    async requestRecoveryPhoneCode(request, reply) {
      const { recoveryId } = request.params as { recoveryId: string };
      const body = request.body as { passwordLinkToken: string; newPhone: string };
      const now = deps.clock.now();
      await openRecovery(deps.db, recoveryId, body.passwordLinkToken, now);
      const newPhone = requirePhone(body.newPhone, '/newPhone');
      await claimCodeRequest(deps.db, 'recovery', recoveryId, now);
      await issueCode(deps, { purpose: 'recovery', subject: recoveryId, phone: newPhone });
      return reply.status(202).send(codeRequested());
    },

    // REQ-F-009: підтвердження номера прив’язане до профілю, номера й операції; діє до межі посилання
    async confirmRecoveryPhone(request, reply) {
      const { recoveryId } = request.params as { recoveryId: string };
      const body = request.body as { passwordLinkToken: string; newPhone: string; code: string };
      await openRecovery(deps.db, recoveryId, body.passwordLinkToken, deps.clock.now());
      const newPhone = requirePhone(body.newPhone, '/newPhone');
      const codeId = await verifyCode(deps, { purpose: 'recovery', subject: recoveryId, phone: newPhone }, body.code);
      const now = deps.clock.now();
      const row = await deps.db.transaction().execute(async (trx) => {
        await openRecovery(trx, recoveryId, body.passwordLinkToken, now, true);
        await consumeCode(trx, codeId, now);
        return trx
          .updateTable('client_access_recovery')
          .set({ confirmed_phone: newPhone, phone_confirmed_at: now.toString() })
          .where('id', '=', recoveryId)
          .returning(RECOVERY_COLUMNS)
          .executeTakeFirstOrThrow();
      });
      return reply.status(200).send(toReview(row));
    },

    // REQ-F-009, REQ-F-010: номер і пароль змінюються разом; сеанси завершуються; старі дані — за невдачі
    async completeClientAccessRecovery(request, reply) {
      const { recoveryId } = request.params as { recoveryId: string };
      const body = request.body as { passwordLinkToken: string; newPassword: string };
      requirePassword(body.newPassword, '/newPassword');
      const before = await openRecovery(deps.db, recoveryId, body.passwordLinkToken, deps.clock.now());
      if (before.confirmed_phone === null) throw phoneNotConfirmed();
      const passwordHash = await hashPassword(body.newPassword);
      const now = deps.clock.now();
      try {
        await deps.db.transaction().execute(async (trx) => {
          const recovery = await openRecovery(trx, recoveryId, body.passwordLinkToken, now, true);
          if (recovery.confirmed_phone === null) throw phoneNotConfirmed();
          await trx.updateTable('client_access_recovery').set({ link_used_at: now.toString() }).where('id', '=', recoveryId).execute();
          // Повторна перевірка вільності номера — унікальний індекс під час спільного збереження.
          await trx
            .updateTable('client_profile')
            .set({ phone: recovery.confirmed_phone, password_hash: passwordHash })
            .where('id', '=', recovery.client_id)
            .execute();
          await endAllClientSessions(trx, recovery.client_id, now);
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw phoneTaken();
        throw error;
      }
      return reply.status(204).send();
    },
  };
}
