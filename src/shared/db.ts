/**
 * @fileoverview Типи таблиць PostgreSQL для Kysely та створення підключення.
 */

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
  /** Залишуваний профіль, якщо цей профіль архівовано після об’єднання (ADD-003). */
  merged_into: Generated<string | null>;
  created_at: Timestamp;
}

export interface ClientMergeTable {
  id: Generated<string>;
  kept_client_id: string;
  duplicate_client_id: string;
  administrator_id: string;
  document_check_result: 'positive' | 'negative';
  reason: string;
  idempotency_key: string;
  moved_pets: Generated<number>;
  moved_appointments: Generated<number>;
  recorded_at: Timestamp;
}

export interface ClientMergeItemTable {
  id: Generated<string>;
  merge_id: string;
  object_type: 'pet' | 'appointment';
  object_id: string;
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
  deceased: Generated<boolean>;
  ownership_closed: Generated<boolean>;
  created_at: Timestamp;
}

export interface PetEventTable {
  id: Generated<string>;
  pet_id: string;
  kind: 'death' | 'closure';
  event_date: string;
  event_time: string | null;
  recorded_at: Timestamp;
  recorded_by: string;
  active: Generated<boolean>;
}

export interface PetEventCorrectionTable {
  id: Generated<string>;
  event_id: string;
  reason: string;
  corrected_at: Timestamp;
  corrected_by: string;
}

export interface AppointmentStatusHistoryTable {
  seq: Generated<string>;
  appointment_id: string;
  previous_status: AppointmentStatus;
  new_status: AppointmentStatus;
  changed_by: string;
  changed_at: Timestamp;
  reason: string | null;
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

export interface WorkInterval {
  start: string;
  end: string;
}

/** Робочі інтервали лікаря на місцеву дату (REQ-F-036); час — `HH:mm` за Europe/Kyiv. */
export interface StaffScheduleTable {
  staff_id: string;
  date: string;
  intervals: ColumnType<WorkInterval[], string, string>;
}

export type AppointmentStatus = 'Підтверджено' | 'Проведений' | 'Скасований' | 'Неявка';

export interface AppointmentTable {
  id: Generated<string>;
  client_id: string;
  pet_id: string;
  veterinarian_id: string;
  starts_at: Timestamp;
  ends_at: Timestamp;
  status: Generated<AppointmentStatus>;
  created_by_type: 'client' | 'staff';
  created_by_id: string;
  idempotency_key: string;
  recommendation_id: Generated<string | null>;
  cancellation_reason: Generated<string | null>;
  created_at: Timestamp;
}

export type MedicalRecordType = 'огляд і лікування' | 'аналіз' | 'обстеження' | 'щеплення' | 'обробка' | 'історична процедура';

/** Вміст версії медичного запису (`recordData`); відсутній ключ — поле не застосовується. */
export interface MedicalData {
  recordType?: Exclude<MedicalRecordType, 'огляд і лікування'>;
  name?: string | null;
  performedDate?: string | null;
  conclusion?: string;
  source?: string | null;
  productName?: string | null;
  reasonForVisit?: string;
  examinationResults?: string;
  diagnosis?: string;
  treatment?: string;
  diet?: string;
}

export interface MedicalRecordTable {
  id: Generated<string>;
  pet_id: string;
  appointment_id: string | null;
  author_id: string;
  record_type: MedicalRecordType;
  created_at: Timestamp;
}

export interface MedicalRecordVersionTable {
  id: Generated<string>;
  record_id: string;
  seq: number;
  reason: string;
  erroneous: boolean;
  data: ColumnType<MedicalData, string, string>;
  created_at: Timestamp;
}

export interface MedicalAttachmentTable {
  id: Generated<string>;
  record_id: string;
  storage_key: string;
  content_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  size_bytes: number;
  created_at: Timestamp;
}

export interface MedicalVersionAttachmentTable {
  version_id: string;
  attachment_id: string;
  position: number;
}

/** Схема БД; таблиці додаються міграціями разом із функціональними пакетами. */
export interface RecommendationTable {
  id: Generated<string>;
  pet_id: string;
  author_id: string;
  format: 'У клініці' | 'Вдома';
  recommendation_text: string;
  booking_guidance: string | null;
  recommended_date: string;
  relative_days: number | null;
  basis_type: 'appointment' | 'performedProcedure' | null;
  basis_id: string | null;
  home_instruction: string | null;
  canceled: Generated<boolean>;
  cancellation_reason: string | null;
  created_at: Timestamp;
}

export interface RecommendationVersionTable {
  id: Generated<string>;
  recommendation_id: string;
  seq: number;
  reason: string;
  changed_at: Timestamp;
  format: string;
  recommendation_text: string;
  booking_guidance: string | null;
  recommended_date: string;
  relative_days: number | null;
  basis_type: string | null;
  basis_id: string | null;
  home_instruction: string | null;
}

export interface ReferralTable {
  id: Generated<string>;
  pet_id: string;
  author_id: string;
  issued_date: string;
  prescribed: string;
  direction: 'аналіз' | 'обстеження' | 'спеціаліст' | 'зовнішня установа';
  institution: string | null;
  appointment_id: string | null;
  annulled: Generated<boolean>;
  annulment_reason: string | null;
  created_at: Timestamp;
}

export interface ReferralRevisionTable {
  id: Generated<string>;
  referral_id: string;
  seq: number;
  reason: string;
  changed_at: Timestamp;
  changed_by: string;
  previous_values: ColumnType<Record<string, unknown>, string, never>;
}

export interface Database {
  client_access_recovery: ClientAccessRecoveryTable;
  sms_code: SmsCodeTable;
  sms_code_request: SmsCodeRequestTable;
  client_invitation: ClientInvitationTable;
  client_profile: ClientProfileTable;
  client_merge: ClientMergeTable;
  client_merge_item: ClientMergeItemTable;
  client_session: ClientSessionTable;
  deletion_trail: DeletionTrailTable;
  staff_account: StaffAccountTable;
  staff_password_link: StaffPasswordLinkTable;
  staff_session: StaffSessionTable;
  login_throttle: LoginThrottleTable;
  pet: PetTable;
  pet_change_proposal: PetChangeProposalTable;
  staff_schedule: StaffScheduleTable;
  appointment: AppointmentTable;
  pet_event: PetEventTable;
  pet_event_correction: PetEventCorrectionTable;
  appointment_status_history: AppointmentStatusHistoryTable;
  medical_record: MedicalRecordTable;
  medical_record_version: MedicalRecordVersionTable;
  medical_attachment: MedicalAttachmentTable;
  medical_version_attachment: MedicalVersionAttachmentTable;
  recommendation: RecommendationTable;
  recommendation_version: RecommendationVersionTable;
  referral: ReferralTable;
  referral_revision: ReferralRevisionTable;
}

/** Порушення унікального обмеження PostgreSQL (унікальність забезпечує БД, а не лише код). */
export const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

/** Спроба послатися на архівний профіль клієнта (ADD-003): тригер БД із кодом CP409. */
export const isArchivedClientViolation = (error: unknown) => (error as { code?: string }).code === 'CP409';

/** Порушення EXCLUDE-обмеження (перетин прийомів) — теж забезпечується БД. */
export const isExclusionViolation = (error: unknown) => (error as { code?: string }).code === '23P01';

export function createDb(connectionString: string, maxConnections = 10): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: maxConnections }) }),
  });
}
