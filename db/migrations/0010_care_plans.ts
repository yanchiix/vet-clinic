import { sql, type Kysely } from 'kysely';

/**
 * Рекомендації й направлення (F06; REQ-F-064–072, 084, 085).
 * Попередні версії рекомендацій і історія виправлень направлень лише додаються (тригер БД).
 * «Перший запис за рекомендацією виграє» гарантує частковий унікальний індекс: не більше одного
 * прийому «Підтверджено» або «Проведений» за однією рекомендацією, зокрема за конкурентних запитів (REQ-F-069).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE recommendation (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE RESTRICT,
      author_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      format text NOT NULL CHECK (format IN ('У клініці', 'Вдома')),
      recommendation_text text NOT NULL CHECK (length(recommendation_text) > 0),
      booking_guidance text,
      recommended_date date NOT NULL,
      relative_days integer CHECK (relative_days >= 1),
      basis_type text CHECK (basis_type IN ('appointment', 'performedProcedure')),
      basis_id uuid,
      home_instruction text,
      canceled boolean NOT NULL DEFAULT false,
      cancellation_reason text,
      created_at timestamptz NOT NULL,
      CHECK ((relative_days IS NULL) = (basis_type IS NULL) AND (basis_type IS NULL) = (basis_id IS NULL)),
      CHECK (format <> 'У клініці' OR (booking_guidance IS NOT NULL AND home_instruction IS NULL)),
      CHECK (format <> 'Вдома' OR (home_instruction IS NOT NULL AND booking_guidance IS NULL AND relative_days IS NULL)),
      CHECK (canceled = (cancellation_reason IS NOT NULL))
    )`.execute(db);
  await sql`CREATE INDEX recommendation_pet ON recommendation (pet_id, created_at)`.execute(db);
  await sql`CREATE INDEX recommendation_author ON recommendation (author_id)`.execute(db);

  await sql`
    CREATE TABLE recommendation_version (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      recommendation_id uuid NOT NULL REFERENCES recommendation (id) ON DELETE RESTRICT,
      seq integer NOT NULL CHECK (seq > 0),
      reason text NOT NULL CHECK (length(reason) > 0),
      changed_at timestamptz NOT NULL,
      format text NOT NULL,
      recommendation_text text NOT NULL,
      booking_guidance text,
      recommended_date date NOT NULL,
      relative_days integer,
      basis_type text,
      basis_id uuid,
      home_instruction text,
      UNIQUE (recommendation_id, seq)
    )`.execute(db);

  await sql`
    CREATE TABLE referral (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE RESTRICT,
      author_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      issued_date date NOT NULL,
      prescribed text NOT NULL CHECK (length(prescribed) > 0),
      direction text NOT NULL CHECK (direction IN ('аналіз', 'обстеження', 'спеціаліст', 'зовнішня установа')),
      institution text,
      appointment_id uuid REFERENCES appointment (id) ON DELETE RESTRICT,
      annulled boolean NOT NULL DEFAULT false,
      annulment_reason text,
      created_at timestamptz NOT NULL,
      CHECK (annulled = (annulment_reason IS NOT NULL))
    )`.execute(db);
  await sql`CREATE INDEX referral_pet ON referral (pet_id, created_at)`.execute(db);
  await sql`CREATE INDEX referral_author ON referral (author_id)`.execute(db);

  await sql`
    CREATE TABLE referral_revision (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      referral_id uuid NOT NULL REFERENCES referral (id) ON DELETE RESTRICT,
      seq integer NOT NULL CHECK (seq > 0),
      reason text NOT NULL CHECK (length(reason) > 0),
      changed_at timestamptz NOT NULL,
      changed_by uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      previous_values jsonb NOT NULL,
      UNIQUE (referral_id, seq)
    )`.execute(db);

  await sql`
    CREATE FUNCTION care_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
    END $$`.execute(db);
  for (const table of ['recommendation_version', 'referral_revision']) {
    await sql`
      CREATE TRIGGER ${sql.raw(`${table}_append_only`)} BEFORE UPDATE OR DELETE ON ${sql.table(table)}
      FOR EACH ROW EXECUTE FUNCTION care_history_immutable()`.execute(db);
  }

  await sql`ALTER TABLE appointment ADD COLUMN recommendation_id uuid REFERENCES recommendation (id) ON DELETE RESTRICT`.execute(db);
  await sql`CREATE INDEX appointment_recommendation ON appointment (recommendation_id) WHERE recommendation_id IS NOT NULL`.execute(db);
  await sql`
    CREATE UNIQUE INDEX appointment_one_active_per_recommendation ON appointment (recommendation_id)
    WHERE recommendation_id IS NOT NULL AND status IN ('Підтверджено', 'Проведений')`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP INDEX IF EXISTS appointment_one_active_per_recommendation`.execute(db);
  await sql`DROP INDEX IF EXISTS appointment_recommendation`.execute(db);
  await sql`ALTER TABLE appointment DROP COLUMN IF EXISTS recommendation_id`.execute(db);
  await sql`DROP TABLE IF EXISTS referral_revision`.execute(db);
  await sql`DROP TABLE IF EXISTS referral`.execute(db);
  await sql`DROP TABLE IF EXISTS recommendation_version`.execute(db);
  await sql`DROP TABLE IF EXISTS recommendation`.execute(db);
  await sql`DROP FUNCTION IF EXISTS care_history_immutable()`.execute(db);
}
