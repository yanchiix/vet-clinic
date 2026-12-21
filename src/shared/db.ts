import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

/** Схема БД; таблиці додаються міграціями разом із функціональними пакетами. */
export interface Database {}

export function createDb(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: maxConnections }) }),
  });
}
