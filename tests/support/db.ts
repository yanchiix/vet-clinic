import { sql, type Kysely } from 'kysely';
import { createDb, type Database } from '../../src/shared/db.ts';
import { testDatabaseUrl } from './env.ts';

let shared: Kysely<Database> | undefined;

/** Пул до тестової БД; міграції застосовує global-setup. */
export function testDb(): Kysely<Database> {
  shared ??= createDb(testDatabaseUrl());
  return shared;
}

export async function closeTestDb(): Promise<void> {
  await shared?.destroy();
  shared = undefined;
}

/** Ізоляція тестів: очищає всі таблиці, крім службових таблиць міграцій. */
export async function resetDatabase(db: Kysely<Database> = testDb()): Promise<void> {
  const { rows } = await sql<{ tablename: string }>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE 'kysely_migration%'`.execute(db);
  if (rows.length === 0) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(', ');
  await sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`).execute(db);
}
