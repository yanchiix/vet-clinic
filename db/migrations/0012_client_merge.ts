import { sql, type Kysely } from 'kysely';

/**
 * Об’єднання дубльованих профілів клієнта (ADD-003; REQ-F-087–089).
 * Профіль-дубль не видаляється: `merged_into` вказує на залишуваний профіль, а номер лишається
 * зарезервованим (унікальність `phone` зберігається). Слід об’єднання й перелік перенесених
 * об’єктів лише додаються (тригер БД); у них немає імен, телефонів і секретів.
 * Тригер забороняє нові посилання тварин і прийомів на архівний профіль; `FOR SHARE` впорядковує
 * такі записи з об’єднанням, що блокує обидва профілі `FOR UPDATE`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE client_profile ADD COLUMN merged_into uuid REFERENCES client_profile (id) ON DELETE RESTRICT`.execute(db);
  await sql`ALTER TABLE client_profile ADD CONSTRAINT client_profile_merged_not_self CHECK (merged_into IS NULL OR merged_into <> id)`.execute(db);
  await sql`CREATE INDEX client_profile_merged_into ON client_profile (merged_into) WHERE merged_into IS NOT NULL`.execute(db);

  await sql`
    CREATE TABLE client_merge (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kept_client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE RESTRICT,
      duplicate_client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE RESTRICT,
      administrator_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE RESTRICT,
      document_check_result text NOT NULL CHECK (document_check_result IN ('positive', 'negative')),
      reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
      idempotency_key text NOT NULL CHECK (length(idempotency_key) > 0),
      moved_pets integer NOT NULL DEFAULT 0 CHECK (moved_pets >= 0),
      moved_appointments integer NOT NULL DEFAULT 0 CHECK (moved_appointments >= 0),
      recorded_at timestamptz NOT NULL,
      CHECK (kept_client_id <> duplicate_client_id),
      CONSTRAINT client_merge_idempotency UNIQUE (administrator_id, idempotency_key)
    )`.execute(db);
  // Профіль-дубль об’єднується не більше одного разу.
  await sql`CREATE UNIQUE INDEX client_merge_one_positive ON client_merge (duplicate_client_id) WHERE document_check_result = 'positive'`.execute(db);
  await sql`CREATE INDEX client_merge_kept ON client_merge (kept_client_id)`.execute(db);
  await sql`CREATE INDEX client_merge_administrator ON client_merge (administrator_id)`.execute(db);

  await sql`
    CREATE TABLE client_merge_item (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      merge_id uuid NOT NULL REFERENCES client_merge (id) ON DELETE RESTRICT,
      object_type text NOT NULL CHECK (object_type IN ('pet', 'appointment')),
      object_id uuid NOT NULL,
      UNIQUE (merge_id, object_type, object_id)
    )`.execute(db);

  for (const table of ['client_merge', 'client_merge_item']) {
    await sql`
      CREATE TRIGGER ${sql.raw(`${table}_append_only`)} BEFORE UPDATE OR DELETE ON ${sql.table(table)}
      FOR EACH ROW EXECUTE FUNCTION care_history_immutable()`.execute(db);
  }

  await sql`
    CREATE FUNCTION assert_client_not_archived() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      target uuid;
      archived uuid;
    BEGIN
      IF TG_TABLE_NAME = 'pet' THEN target := NEW.current_owner_id; ELSE target := NEW.client_id; END IF;
      IF target IS NULL THEN RETURN NEW; END IF;
      SELECT merged_into INTO archived FROM client_profile WHERE id = target FOR SHARE;
      IF archived IS NOT NULL THEN
        RAISE EXCEPTION 'client_profile_archived' USING ERRCODE = 'CP409';
      END IF;
      RETURN NEW;
    END $$`.execute(db);
  await sql`
    CREATE TRIGGER pet_owner_not_archived BEFORE INSERT OR UPDATE OF current_owner_id ON pet
    FOR EACH ROW EXECUTE FUNCTION assert_client_not_archived()`.execute(db);
  await sql`
    CREATE TRIGGER appointment_client_not_archived BEFORE INSERT OR UPDATE OF client_id ON appointment
    FOR EACH ROW EXECUTE FUNCTION assert_client_not_archived()`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TRIGGER IF EXISTS appointment_client_not_archived ON appointment`.execute(db);
  await sql`DROP TRIGGER IF EXISTS pet_owner_not_archived ON pet`.execute(db);
  await sql`DROP FUNCTION IF EXISTS assert_client_not_archived()`.execute(db);
  await sql`DROP TABLE IF EXISTS client_merge_item`.execute(db);
  await sql`DROP TABLE IF EXISTS client_merge`.execute(db);
  await sql`ALTER TABLE client_profile DROP CONSTRAINT IF EXISTS client_profile_merged_not_self`.execute(db);
  await sql`DROP INDEX IF EXISTS client_profile_merged_into`.execute(db);
  await sql`ALTER TABLE client_profile DROP COLUMN IF EXISTS merged_into`.execute(db);
}
