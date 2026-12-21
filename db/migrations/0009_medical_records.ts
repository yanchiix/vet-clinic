import { sql, type Kysely } from 'kysely';

/**
 * Медична історія (REQ-F-054–063, 083): запис, його версії й вкладення лише додаються.
 * Оновлення й видалення рядків блокує тригер БД — медична історія не знищується (REQ-F-060, 083).
 * Поточний стан запису — остання версія; попередні версії та їхні вкладення зберігаються.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE medical_record (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE RESTRICT,
      appointment_id uuid REFERENCES appointment (id) ON DELETE RESTRICT,
      author_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      record_type text NOT NULL CHECK (record_type IN ('огляд і лікування', 'аналіз', 'обстеження', 'щеплення', 'обробка', 'історична процедура')),
      created_at timestamptz NOT NULL,
      CHECK (record_type <> 'огляд і лікування' OR appointment_id IS NOT NULL)
    )`.execute(db);
  await sql`CREATE INDEX medical_record_pet ON medical_record (pet_id, created_at)`.execute(db);
  await sql`CREATE INDEX medical_record_appointment ON medical_record (appointment_id) WHERE appointment_id IS NOT NULL`.execute(db);
  await sql`CREATE INDEX medical_record_author ON medical_record (author_id)`.execute(db);

  await sql`
    CREATE TABLE medical_record_version (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid NOT NULL REFERENCES medical_record (id) ON DELETE RESTRICT,
      seq integer NOT NULL CHECK (seq > 0),
      reason text NOT NULL CHECK (length(reason) > 0),
      erroneous boolean NOT NULL DEFAULT false,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL,
      CONSTRAINT medical_record_version_seq UNIQUE (record_id, seq)
    )`.execute(db);

  await sql`
    CREATE TABLE medical_attachment (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid NOT NULL REFERENCES medical_record (id) ON DELETE RESTRICT,
      storage_key uuid NOT NULL UNIQUE,
      content_type text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
      size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10000000),
      created_at timestamptz NOT NULL
    )`.execute(db);

  await sql`
    CREATE TABLE medical_version_attachment (
      version_id uuid NOT NULL REFERENCES medical_record_version (id) ON DELETE RESTRICT,
      attachment_id uuid NOT NULL REFERENCES medical_attachment (id) ON DELETE RESTRICT,
      position integer NOT NULL CHECK (position >= 0),
      PRIMARY KEY (version_id, attachment_id)
    )`.execute(db);

  await sql`
    CREATE FUNCTION medical_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
    END $$`.execute(db);
  for (const table of ['medical_record', 'medical_record_version', 'medical_attachment', 'medical_version_attachment']) {
    await sql`
      CREATE TRIGGER ${sql.raw(`${table}_append_only`)} BEFORE UPDATE OR DELETE ON ${sql.table(table)}
      FOR EACH ROW EXECUTE FUNCTION medical_history_immutable()`.execute(db);
  }
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS medical_version_attachment`.execute(db);
  await sql`DROP TABLE IF EXISTS medical_attachment`.execute(db);
  await sql`DROP TABLE IF EXISTS medical_record_version`.execute(db);
  await sql`DROP TABLE IF EXISTS medical_record`.execute(db);
  await sql`DROP FUNCTION IF EXISTS medical_history_immutable()`.execute(db);
}
