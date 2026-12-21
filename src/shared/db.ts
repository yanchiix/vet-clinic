import type { ColumnType, Generated } from 'kysely';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

type Timestamp = ColumnType<Date, string, string>;

export interface StaffAccountTable {
  id: Generated<string>;
  login: string;
  role: 'administrator' | 'veterinarian';
  blocked: Generated<boolean>;
  password_hash: string | null;
  created_at: Timestamp;
}

export interface StaffPasswordLinkTable {
  id: Generated<string>;
  staff_id: string;
  token_hash: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  revoked_at: Timestamp | null;
}

export interface StaffSessionTable {
  id: Generated<string>;
  staff_id: string;
  token_hash: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  ended_at: Timestamp | null;
}

export interface LoginThrottleTable {
  login_key: string;
  failures: number;
  locked_until: Timestamp | null;
}

export interface DeletionTrailTable {
  id: Generated<string>;
  object_type: string;
  object_id: string;
  author_id: string;
  deleted_at: Timestamp;
  reason: string;
}

/** Схема БД; таблиці додаються міграціями разом із функціональними пакетами. */
export interface Database {
  deletion_trail: DeletionTrailTable;
  staff_account: StaffAccountTable;
  staff_password_link: StaffPasswordLinkTable;
  staff_session: StaffSessionTable;
  login_throttle: LoginThrottleTable;
}

export function createDb(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: maxConnections }) }),
  });
}
