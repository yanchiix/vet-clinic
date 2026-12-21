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

export interface ClientProfileTable {
  id: Generated<string>;
  first_name: string;
  last_name: string;
  phone: string;
  email: string | null;
  password_hash: string | null;
  created_at: Timestamp;
}

export interface ClientInvitationTable {
  id: Generated<string>;
  client_id: string;
  token_hash: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  revoked_at: Timestamp | null;
}

export interface ClientSessionTable {
  id: Generated<string>;
  client_id: string;
  token_hash: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  ended_at: Timestamp | null;
}

export type SmsCodePurpose = 'registration' | 'password_reset' | 'phone_change' | 'recovery';

/** Дані самостійної реєстрації до підтвердження номера (REQ-F-003). */
export interface PendingRegistration {
  firstName: string;
  lastName: string;
  email: string | null;
}

export interface SmsCodeTable {
  id: Generated<string>;
  purpose: SmsCodePurpose;
  subject: string;
  phone: string;
  code_hmac: string;
  registration: ColumnType<PendingRegistration | null, string | null, string | null>;
  created_at: Timestamp;
  expires_at: Timestamp;
  failed_attempts: Generated<number>;
  used_at: Timestamp | null;
  revoked_at: Timestamp | null;
}

export interface SmsCodeRequestTable {
  purpose: SmsCodePurpose;
  subject: string;
  last_requested_at: Timestamp;
}

export interface ClientAccessRecoveryTable {
  id: Generated<string>;
  client_id: string;
  administrator_id: string;
  result: 'positive' | 'negative';
  reviewed_at: Timestamp;
  link_token_hash: string | null;
  link_expires_at: Timestamp | null;
  link_used_at: Timestamp | null;
  revoked_at: Timestamp | null;
  confirmed_phone: string | null;
  phone_confirmed_at: Timestamp | null;
}

export interface PetTable {
  id: Generated<string>;
  current_owner_id: string | null;
  name: string;
  species: string;
  sex: 'Самець' | 'Самка' | 'Невідомо';
  breed: string | null;
  breed_unknown: boolean;
  birth_date: string | null;
  birth_year: number | null;
  birth_unknown: boolean;
  passport_number: string | null;
  microchip: string | null;
  data_confirmed: boolean;
  verification_explanation: string | null;
  created_at: Timestamp;
}

export interface PetChangeProposalTable {
  id: Generated<string>;
  pet_id: string;
  proposed_data: ColumnType<Record<string, unknown>, string, string>;
  decision: 'approved' | 'rejected' | null;
  rejection_reason: string | null;
  created_at: Timestamp;
  decided_at: Timestamp | null;
  decided_by: string | null;
}

/** Схема БД; таблиці додаються міграціями разом із функціональними пакетами. */
export interface Database {
  client_access_recovery: ClientAccessRecoveryTable;
  sms_code: SmsCodeTable;
  sms_code_request: SmsCodeRequestTable;
  client_invitation: ClientInvitationTable;
  client_profile: ClientProfileTable;
  client_session: ClientSessionTable;
  deletion_trail: DeletionTrailTable;
  staff_account: StaffAccountTable;
  staff_password_link: StaffPasswordLinkTable;
  staff_session: StaffSessionTable;
  login_throttle: LoginThrottleTable;
  pet: PetTable;
  pet_change_proposal: PetChangeProposalTable;
}

/** Порушення унікального обмеження PostgreSQL (унікальність забезпечує БД, а не лише код). */
export const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

export function createDb(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: maxConnections }) }),
  });
}
