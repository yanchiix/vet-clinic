import { sql } from 'kysely';
import { testDb } from './db.ts';

/** Усі текстові значення таблиць схеми public одним рядком (огляд сховища, AC-NF-014). */
export async function storedText(): Promise<string> {
  const db = testDb();
  const { rows: columns } = await sql<{ table_name: string; column_name: string }>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying')`.execute(db);
  const values: string[] = [];
  for (const { table_name, column_name } of columns) {
    const { rows } = await sql<{ v: string | null }>`SELECT ${sql.ref(column_name)} AS v FROM ${sql.table(table_name)}`.execute(db);
    values.push(...rows.map((r) => r.v ?? ''));
  }
  return values.join('\n');
}
