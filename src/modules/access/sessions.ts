import type { Temporal } from '@js-temporal/polyfill';
import type { FastifyRequest } from 'fastify';
import { sql, type Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import type { Database } from '../../shared/db.ts';
import { ApiError } from '../../shared/errors.ts';
import { hashPassword, verifyPassword } from '../../shared/passwords.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import type { ModuleDeps } from '../deps.ts';
import { clearFailures, isLocked, recordFailure, throttleKey } from './login-throttle.ts';

/** REQ-NF-012: сеанс працівника завершується після 30 хвилин без запитів. */
export const STAFF_IDLE_TIMEOUT_MINUTES = 30;

const loginDenied = () => new ApiError(401, 'unauthorized', 'Не вдалося виконати вхід.');
const loginLocked = () => new ApiError(429, 'login_locked', 'Вхід тимчасово недоступний. Спробуйте пізніше.');
const unauthorized = () => new ApiError(401, 'unauthorized', 'Потрібен вхід.');

/** Хеш для перевірки неіснуючого логіна: час відповіді не розкриває наявність запису. */
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(newSecretToken()));

/** Завершує всі відкриті сеанси працівника (відновлення пароля, блокування). */
export async function endAllStaffSessions(db: Kysely<Database>, staffId: string, now: Temporal.Instant): Promise<void> {
  await db
    .updateTable('staff_session')
    .set({ ended_at: now.toString() })
    .where('staff_id', '=', staffId)
    .where('ended_at', 'is', null)
    .execute();
}

/**
 * Перевірка StaffAuth для кожного запиту (REQ-NF-015): чинний відкритий сеанс,
 * незаблокований працівник, бездіяльність менше 30 хвилин. Успішний запит продовжує строк.
 */
export function createStaffAuth(deps: ModuleDeps) {
  return async (request: FastifyRequest): Promise<void> => {
    const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '');
    if (!match?.[1]) throw unauthorized();
    const now = deps.clock.now();
    const cutoff = now.subtract({ minutes: STAFF_IDLE_TIMEOUT_MINUTES }).toString();
    const { rows } = await sql<{ session_id: string; staff_id: string; role: 'administrator' | 'veterinarian' }>`
      UPDATE staff_session AS s SET last_seen_at = GREATEST(s.last_seen_at, ${now.toString()}::timestamptz)
      FROM staff_account AS a
      WHERE a.id = s.staff_id AND NOT a.blocked
        AND s.token_hash = ${hashSecretToken(match[1])} AND s.ended_at IS NULL
        AND s.last_seen_at > ${cutoff}::timestamptz
      RETURNING s.id AS session_id, a.id AS staff_id, a.role`.execute(deps.db);
    const session = rows[0];
    if (!session) throw unauthorized();
    request.actor = { type: 'staff', id: session.staff_id, role: session.role };
    request.sessionId = session.session_id;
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

    // REQ-F-075
    async getCurrentSession(request, reply) {
      const actor = request.actor;
      if (actor.type !== 'staff') throw unauthorized();
      return reply.status(200).send({ userId: actor.id, role: actor.role, idleTimeoutMinutes: STAFF_IDLE_TIMEOUT_MINUTES });
    },

    // REQ-F-075: завершує лише поточний сеанс
    async deleteCurrentSession(request, reply) {
      if (request.sessionId === undefined) throw unauthorized();
      await deps.db
        .updateTable('staff_session')
        .set({ ended_at: deps.clock.now().toString() })
        .where('id', '=', request.sessionId)
        .where('ended_at', 'is', null)
        .execute();
      return reply.status(204).send();
    },
  };
}
