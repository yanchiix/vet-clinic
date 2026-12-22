/**
 * @fileoverview Вхід, вихід і строк бездіяльності сеансів клієнта (REQ-F-005, REQ-NF-012).
 */

import type { Temporal } from '@js-temporal/polyfill';
import { sql, type Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database } from '../../shared/db.ts';
import { verifyPassword } from '../../shared/passwords.ts';
import { requirePhone } from '../../shared/input.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import type { ModuleDeps } from '../deps.ts';
import { getDummyHash, loginDenied, loginLocked } from './credentials.ts';
import { clearFailures, isLocked, recordFailure } from './login-throttle.ts';

/** REQ-NF-012: сеанс клієнта завершується після 24 годин без запитів. */
export const CLIENT_IDLE_TIMEOUT_MINUTES = 1440;

/**
 * Ключ лічильника входу клієнта — нормалізований номер незалежно від наявності профілю.
 * Не перетинається з ключами працівників: логін не може містити «+» (REQ-F-013).
 */
const clientThrottleKey = (phone: string) => phone;

/**
 * Завершує всі чинні сеанси клієнта (REQ-F-010).
 */
export async function endAllClientSessions(db: Kysely<Database>, clientId: string, now: Temporal.Instant): Promise<void> {
  await db
    .updateTable('client_session')
    .set({ ended_at: now.toString() })
    .where('client_id', '=', clientId)
    .where('ended_at', 'is', null)
    .execute();
}

/** Чинний сеанс клієнта за хешем токена; запит продовжує строк бездіяльності. */
export async function touchClientSession(
  db: Kysely<Database>,
  tokenHash: string,
  now: Temporal.Instant,
): Promise<{ session_id: string; client_id: string } | undefined> {
  const cutoff = now.subtract({ minutes: CLIENT_IDLE_TIMEOUT_MINUTES }).toString();
  const { rows } = await sql<{ session_id: string; client_id: string }>`
    UPDATE client_session AS s SET last_seen_at = GREATEST(s.last_seen_at, ${now.toString()}::timestamptz)
    WHERE s.token_hash = ${tokenHash} AND s.ended_at IS NULL AND s.last_seen_at > ${cutoff}::timestamptz
    RETURNING s.id AS session_id, s.client_id`.execute(db);
  return rows[0];
}

/** Чи є чинний сеанс клієнта з таким токеном (без продовження строку). */
export async function isOpenClientSession(db: Kysely<Database>, tokenHash: string, now: Temporal.Instant): Promise<boolean> {
  const row = await db
    .selectFrom('client_session')
    .select('id')
    .where('token_hash', '=', tokenHash)
    .where('ended_at', 'is', null)
    .where('last_seen_at', '>', toDate(now.subtract({ minutes: CLIENT_IDLE_TIMEOUT_MINUTES })))
    .executeTakeFirst();
  return row !== undefined;
}

export function createClientSessionHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-005, REQ-NF-011: телефон і пароль без SMS-коду; 5 помилок → 15 хвилин
    async createClientSession(request, reply) {
      const body = request.body as { phone: string; password: string };
      const phone = requirePhone(body.phone, '/phone');
      const now = deps.clock.now();
      const key = clientThrottleKey(phone);
      if (await isLocked(deps.db, key, now)) throw loginLocked();

      const profile = await deps.db
        .selectFrom('client_profile')
        .select(['id', 'password_hash'])
        .where('phone', '=', phone)
        // Архівний профіль після об’єднання не входить (REQ-F-089): відповідь як при невірних облікових даних.
        .where('merged_into', 'is', null)
        .executeTakeFirst();
      const passwordMatches = await verifyPassword(profile?.password_hash ?? (await getDummyHash()), body.password);
      if (!profile || profile.password_hash === null || !passwordMatches) {
        await recordFailure(deps.db, key, now);
        throw loginDenied();
      }

      await clearFailures(deps.db, key);
      const token = newSecretToken();
      await deps.db
        .insertInto('client_session')
        .values({ client_id: profile.id, token_hash: hashSecretToken(token), created_at: now.toString(), last_seen_at: now.toString() })
        .execute();
      return reply.status(200).send({ accessToken: token, tokenType: 'Bearer' });
    },
  };
}
