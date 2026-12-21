import { sql, type Kysely } from 'kysely';

/**
 * SMS-коди (REQ-F-006) і особисте відновлення доступу клієнта (REQ-F-009).
 * Код зберігається лише як HMAC-SHA-256 із секретом застосунку (DEP-005, REQ-NF-014);
 * чинним для дії й суб’єкта лишається один код. Посилання відновлення — лише SHA-256.
 */
export async function up(db: Kysely<any>): Promise<void> {
  // Дія: registration — суб’єкт номер; password_reset, phone_change — профіль; recovery — операція відновлення.
  await sql`
    CREATE TABLE sms_code (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      purpose text NOT NULL CHECK (purpose IN ('registration', 'password_reset', 'phone_change', 'recovery')),
      subject text NOT NULL,
      phone text NOT NULL CHECK (phone ~ '^\\+380[0-9]{9}$'),
      code_hmac text NOT NULL,
      registration jsonb,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
      used_at timestamptz,
      revoked_at timestamptz,
      CHECK (expires_at > created_at),
      CHECK ((purpose = 'registration') = (registration IS NOT NULL))
    )`.execute(db);
  await sql`
    CREATE UNIQUE INDEX sms_code_one_open ON sms_code (purpose, subject)
    WHERE used_at IS NULL AND revoked_at IS NULL`.execute(db);

  // Правило 60 секунд: час останнього запиту коду для дії й суб’єкта, зокрема після збою надсилання.
  await sql`
    CREATE TABLE sms_code_request (
      purpose text NOT NULL,
      subject text NOT NULL,
      last_requested_at timestamptz NOT NULL,
      PRIMARY KEY (purpose, subject)
    )`.execute(db);

  // Результат перевірки документа: адміністратор, час, результат — без копії й реквізитів документа.
  await sql`
    CREATE TABLE client_access_recovery (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE CASCADE,
      administrator_id uuid NOT NULL REFERENCES staff_account (id),
      result text NOT NULL CHECK (result IN ('positive', 'negative')),
      reviewed_at timestamptz NOT NULL,
      link_token_hash text UNIQUE,
      link_expires_at timestamptz,
      link_used_at timestamptz,
      revoked_at timestamptz,
      confirmed_phone text CHECK (confirmed_phone ~ '^\\+380[0-9]{9}$'),
      phone_confirmed_at timestamptz,
      CHECK ((result = 'positive') = (link_token_hash IS NOT NULL AND link_expires_at IS NOT NULL)),
      CHECK ((confirmed_phone IS NULL) = (phone_confirmed_at IS NULL))
    )`.execute(db);
  // Одна незавершена позитивна операція на профіль: нове посилання скасовує попередню.
  await sql`
    CREATE UNIQUE INDEX client_access_recovery_one_open ON client_access_recovery (client_id)
    WHERE result = 'positive' AND link_used_at IS NULL AND revoked_at IS NULL`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS client_access_recovery`.execute(db);
  await sql`DROP TABLE IF EXISTS sms_code_request`.execute(db);
  await sql`DROP TABLE IF EXISTS sms_code`.execute(db);
}
