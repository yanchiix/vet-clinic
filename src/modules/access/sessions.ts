/**
 * @fileoverview Сеанси працівників і схеми безпеки `StaffAuth`/`ClientAuth`.
 */

import type { Temporal } from '@js-temporal/polyfill';
import type { FastifyRequest } from 'fastify';
import { sql, type Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database } from '../../shared/db.ts';
import { forbidden, unauthorized } from '../../shared/errors.ts';
import { verifyPassword } from '../../shared/passwords.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import type { ModuleDeps } from '../deps.ts';
import { CLIENT_IDLE_TIMEOUT_MINUTES, isOpenClientSession, touchClientSession } from './client-sessions.ts';
import { bearerToken, getDummyHash, loginDenied, loginLocked } from './credentials.ts';
import { clearFailures, isLocked, recordFailure, throttleKey } from './login-throttle.ts';

/** REQ-NF-012: сеанс працівника завершується після 30 хвилин без запитів. */
export const STAFF_IDLE_TIMEOUT_MINUTES = 30;

/** Завершує всі відкриті сеанси працівника (відновлення пароля, блокування). */
export async function endAllStaffSessions(db: Kysely<Database>, staffId: string, now: Temporal.Instant): Promise<void> {
  await db
    .updateTable('staff_session')
    .set({ ended_at: now.toString() })
    .where('staff_id', '=', staffId)
    .where('ended_at', 'is', null)
    .execute();
}

/** Чинний сеанс незаблокованого працівника за хешем токена; запит продовжує строк. */
async function touchStaffSession(db: Kysely<Database>, tokenHash: string, now: Temporal.Instant) {
  const cutoff = now.subtract({ minutes: STAFF_IDLE_TIMEOUT_MINUTES }).toString();
  const { rows } = await sql<{ session_id: string; staff_id: string; role: 'administrator' | 'veterinarian' }>`
    UPDATE staff_session AS s SET last_seen_at = GREATEST(s.last_seen_at, ${now.toString()}::timestamptz)
    FROM staff_account AS a
    WHERE a.id = s.staff_id AND NOT a.blocked
      AND s.token_hash = ${tokenHash} AND s.ended_at IS NULL
      AND s.last_seen_at > ${cutoff}::timestamptz
    RETURNING s.id AS session_id, a.id AS staff_id, a.role`.execute(db);
  return rows[0];
}

/** Чи є чинний сеанс незаблокованого працівника з таким токеном (без продовження строку). */
async function isOpenStaffSession(db: Kysely<Database>, tokenHash: string, now: Temporal.Instant): Promise<boolean> {
  const row = await db
    .selectFrom('staff_session as s')
    .innerJoin('staff_account as a', 'a.id', 's.staff_id')
    .select('s.id')
    .where('s.token_hash', '=', tokenHash)
    .where('s.ended_at', 'is', null)
    .where('a.blocked', '=', false)
    .where('s.last_seen_at', '>', toDate(now.subtract({ minutes: STAFF_IDLE_TIMEOUT_MINUTES })))
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Схеми безпеки контракту, що перевіряються для кожного запиту (REQ-NF-015, REQ-F-018).
 * Недійсний, завершений чи прострочений токен — 401; чинний токен іншої ролі — 403
 * (клієнтський сеанс не надає робочих дій, і навпаки). Сеанс іншої ролі не продовжується.
 */
export function createAuthHandlers(deps: ModuleDeps) {
  return {
    // Працівник: незаблокований, бездіяльність менше 30 хвилин.
    async StaffAuth(request: FastifyRequest): Promise<void> {
      const token = bearerToken(request);
      if (!token) throw unauthorized();
      const tokenHash = hashSecretToken(token);
      const now = deps.clock.now();
      const session = await touchStaffSession(deps.db, tokenHash, now);
      if (!session) throw (await isOpenClientSession(deps.db, tokenHash, now)) ? forbidden() : unauthorized();
      request.actor = { type: 'staff', id: session.staff_id, role: session.role };
      request.sessionId = session.session_id;
    },

    // Клієнт: бездіяльність менше 24 годин.
    async ClientAuth(request: FastifyRequest): Promise<void> {
      const token = bearerToken(request);
      if (!token) throw unauthorized();
      const tokenHash = hashSecretToken(token);
      const now = deps.clock.now();
      const session = await touchClientSession(deps.db, tokenHash, now);
      if (!session) throw (await isOpenStaffSession(deps.db, tokenHash, now)) ? forbidden() : unauthorized();
      request.actor = { type: 'client', id: session.client_id };
      request.sessionId = session.session_id;
    },
  };
}

export function createSessionHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-013, REQ-NF-011
    async createStaffSession(request, reply) {
      const { login, password } = request.body as { login: string; password: string };
      const now = deps.clock.now();
      const key = throttleKey(login);
      if (await isLocked(deps.db, key, now)) throw loginLocked();

      const account = await deps.db
        .selectFrom('staff_account')
        .select(['id', 'password_hash', 'blocked'])
        .where(sql<string>`lower(login)`, '=', key)
        .executeTakeFirst();
      const passwordMatches = await verifyPassword(account?.password_hash ?? (await getDummyHash()), password);
      if (!account || account.password_hash === null || account.blocked || !passwordMatches) {
        await recordFailure(deps.db, key, now);
        throw loginDenied();
      }

      await clearFailures(deps.db, key);
      const token = newSecretToken();
      await deps.db
        .insertInto('staff_session')
        .values({ staff_id: account.id, token_hash: hashSecretToken(token), created_at: now.toString(), last_seen_at: now.toString() })
        .execute();
      return reply.status(200).send({ accessToken: token, tokenType: 'Bearer' });
    },

    // REQ-F-075, REQ-F-018: ідентифікатор і роль поточного токена
    async getCurrentSession(request, reply) {
      const actor = request.actor;
      if (actor.type === 'staff') {
        return reply.status(200).send({ userId: actor.id, role: actor.role, idleTimeoutMinutes: STAFF_IDLE_TIMEOUT_MINUTES });
      }
      if (actor.type === 'client') {
        return reply.status(200).send({ userId: actor.id, role: 'client', idleTimeoutMinutes: CLIENT_IDLE_TIMEOUT_MINUTES });
      }
      throw unauthorized();
    },

    // REQ-F-075: завершує лише поточний сеанс
    async deleteCurrentSession(request, reply) {
      const { actor, sessionId } = request;
      if (sessionId === undefined || actor.type === 'anonymous') throw unauthorized();
      const table = actor.type === 'staff' ? 'staff_session' : 'client_session';
      await deps.db
        .updateTable(table)
        .set({ ended_at: deps.clock.now().toString() })
        .where('id', '=', sessionId)
        .where('ended_at', 'is', null)
        .execute();
      return reply.status(204).send();
    },
  };
}
