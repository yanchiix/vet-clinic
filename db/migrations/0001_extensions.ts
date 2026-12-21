import { sql, type Kysely } from 'kysely';

/** btree_gist потрібне для EXCLUDE-обмежень неперетину прийомів (REQ-F-041). */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS btree_gist`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP EXTENSION IF EXISTS btree_gist`.execute(db);
}
