import { sql, type Kysely } from 'kysely';

/**
 * Позначки смерті й припинення опіки (F07; REQ-F-030–033) та історія статусів прийому (F08; REQ-F-049).
 * Позначки `pet.deceased` / `pet.ownership_closed` змінюються лише разом із подією в одній транзакції
 * за блокування картки; частковий унікальний індекс гарантує не більше однієї діючої події кожного виду.
 * Виправлення подій і історія статусів лише додаються (тригер БД).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE pet ADD COLUMN deceased boolean NOT NULL DEFAULT false`.execute(db);
  await sql`ALTER TABLE pet ADD COLUMN ownership_closed boolean NOT NULL DEFAULT false`.execute(db);

  await sql`
    CREATE TABLE pet_event (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE RESTRICT,
      kind text NOT NULL CHECK (kind IN ('death', 'closure')),
      event_date date NOT NULL,
      event_time text CHECK (event_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
      recorded_at timestamptz NOT NULL,
      recorded_by uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      active boolean NOT NULL DEFAULT true
    )`.execute(db);
  await sql`CREATE INDEX pet_event_pet ON pet_event (pet_id, recorded_at)`.execute(db);
  await sql`CREATE INDEX pet_event_recorded_by ON pet_event (recorded_by)`.execute(db);
  await sql`CREATE UNIQUE INDEX pet_event_one_active ON pet_event (pet_id, kind) WHERE active`.execute(db);

  await sql`
    CREATE TABLE pet_event_correction (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      event_id uuid NOT NULL REFERENCES pet_event (id) ON DELETE RESTRICT,
      reason text NOT NULL CHECK (length(reason) > 0),
      corrected_at timestamptz NOT NULL,
      corrected_by uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT
    )`.execute(db);
  await sql`CREATE INDEX pet_event_correction_event ON pet_event_correction (event_id, corrected_at)`.execute(db);
  await sql`CREATE INDEX pet_event_correction_by ON pet_event_correction (corrected_by)`.execute(db);

  await sql`ALTER TABLE appointment ADD COLUMN cancellation_reason text`.execute(db);

  await sql`
    CREATE TABLE appointment_status_history (
      seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      appointment_id uuid NOT NULL REFERENCES appointment (id) ON DELETE RESTRICT,
      previous_status text NOT NULL,
      new_status text NOT NULL,
      changed_by uuid NOT NULL,
      changed_at timestamptz NOT NULL,
      reason text
    )`.execute(db);
  await sql`CREATE INDEX appointment_status_history_appointment ON appointment_status_history (appointment_id, seq)`.execute(db);

  for (const table of ['pet_event_correction', 'appointment_status_history']) {
    await sql`
      CREATE TRIGGER ${sql.raw(`${table}_append_only`)} BEFORE UPDATE OR DELETE ON ${sql.table(table)}
      FOR EACH ROW EXECUTE FUNCTION care_history_immutable()`.execute(db);
  }
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS appointment_status_history`.execute(db);
  await sql`ALTER TABLE appointment DROP COLUMN IF EXISTS cancellation_reason`.execute(db);
  await sql`DROP TABLE IF EXISTS pet_event_correction`.execute(db);
  await sql`DROP TABLE IF EXISTS pet_event`.execute(db);
  await sql`ALTER TABLE pet DROP COLUMN IF EXISTS ownership_closed`.execute(db);
  await sql`ALTER TABLE pet DROP COLUMN IF EXISTS deceased`.execute(db);
}
