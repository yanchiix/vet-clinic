/**
 * @fileoverview Тимчасове блокування входу після невдалих спроб (REQ-NF-011).
 */

import type { Temporal } from '@js-temporal/polyfill';
import { sql, type Kysely } from 'kysely';
import { toDate } from '../../shared/clock.ts';
import type { Database } from '../../shared/db.ts';

/** REQ-NF-011: 5 невдалих спроб поспіль → 15 хвилин без входу. */
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_LOCK_DURATION = { minutes: 15 } as const;

/** Ключ лічильника — логін без регістру; не залежить від наявності облікового запису. */
export const throttleKey = (login: string) => login.toLowerCase();

/**
 * @returns `true`, поки для ключа діє блокування входу (REQ-NF-011).
 */
export async function isLocked(db: Kysely<Database>, key: string, now: Temporal.Instant): Promise<boolean> {
  const row = await db
    .selectFrom('login_throttle')
    .select('locked_until')
    .where('login_key', '=', key)
    .where('locked_until', '>', toDate(now))
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Атомарно рахує невдалу спробу. Завершене блокування обнуляє лічильник; чинне не
 * подовжується й не змінюється. Після межі встановлюється блокування на 15 хвилин.
 */
export async function recordFailure(db: Kysely<Database>, key: string, now: Temporal.Instant): Promise<void> {
  const at = now.toString();
  const { rows } = await sql<{ failures: number }>`
    INSERT INTO login_throttle AS t (login_key, failures, locked_until) VALUES (${key}, 1, NULL)
    ON CONFLICT (login_key) DO UPDATE SET
      failures = CASE
        WHEN t.locked_until IS NULL THEN t.failures + 1
        WHEN t.locked_until <= ${at}::timestamptz THEN 1
        ELSE t.failures END,
      locked_until = CASE WHEN t.locked_until <= ${at}::timestamptz THEN NULL ELSE t.locked_until END
    RETURNING failures`.execute(db);
  if ((rows[0]?.failures ?? 0) >= LOGIN_FAILURE_LIMIT) {
    await db
      .updateTable('login_throttle')
      .set({ failures: 0, locked_until: now.add(LOGIN_LOCK_DURATION).toString() })
      .where('login_key', '=', key)
      .where('locked_until', 'is', null)
      .where('failures', '>=', LOGIN_FAILURE_LIMIT)
      .execute();
  }
}

/** Успішний вхід обнуляє лічильник. */
export async function clearFailures(db: Kysely<Database>, key: string): Promise<void> {
  await db.deleteFrom('login_throttle').where('login_key', '=', key).execute();
}
