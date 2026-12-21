import { sql, type Kysely } from 'kysely';

/**
 * Розклад лікарів на дати (REQ-F-036) і прийоми (REQ-F-039–045, 082).
 * Неперетин прийомів лікаря й тварини (REQ-F-041) та ключ повтору автора (REQ-F-042)
 * забезпечує БД, а не лише код. Скасований прийом час не займає.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE staff_schedule (
      staff_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      date date NOT NULL,
      intervals jsonb NOT NULL CHECK (jsonb_typeof(intervals) = 'array' AND jsonb_array_length(intervals) > 0),
      PRIMARY KEY (staff_id, date)
    )`.execute(db);

  await sql`
    CREATE TABLE appointment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE RESTRICT,
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE RESTRICT,
      veterinarian_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL,
      status text NOT NULL DEFAULT 'Підтверджено' CHECK (status IN ('Підтверджено', 'Проведений', 'Скасований', 'Неявка')),
      created_by_type text NOT NULL CHECK (created_by_type IN ('client', 'staff')),
      created_by_id uuid NOT NULL,
      idempotency_key text NOT NULL CHECK (length(idempotency_key) > 0),
      created_at timestamptz NOT NULL,
      CHECK (ends_at > starts_at),
      CONSTRAINT appointment_idempotency UNIQUE (created_by_type, created_by_id, idempotency_key),
      CONSTRAINT appointment_veterinarian_no_overlap EXCLUDE USING gist (
        veterinarian_id WITH =, tstzrange(starts_at, ends_at) WITH &&
      ) WHERE (status <> 'Скасований'),
      CONSTRAINT appointment_pet_no_overlap EXCLUDE USING gist (
        pet_id WITH =, tstzrange(starts_at, ends_at) WITH &&
      ) WHERE (status <> 'Скасований')
    )`.execute(db);
  await sql`CREATE INDEX appointment_client ON appointment (client_id, starts_at)`.execute(db);
  await sql`CREATE INDEX appointment_starts_at ON appointment (starts_at)`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS appointment`.execute(db);
  await sql`DROP TABLE IF EXISTS staff_schedule`.execute(db);
}
