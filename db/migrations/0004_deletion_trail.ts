import { sql, type Kysely } from 'kysely';

/**
 * Слід фізичного видалення (REQ-F-086): тип і ідентифікатор об’єкта, автор, час, причина.
 * Без вмісту видаленого запису. Рядки сліду не змінюються й не видаляються.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE deletion_trail (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      object_type text NOT NULL,
      object_id text NOT NULL,
      author_id uuid NOT NULL,
      deleted_at timestamptz NOT NULL,
      reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500)
    )`.execute(db);
  await sql`
    CREATE FUNCTION deletion_trail_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'deletion_trail is append-only';
    END $$`.execute(db);
  await sql`
    CREATE TRIGGER deletion_trail_append_only BEFORE UPDATE OR DELETE ON deletion_trail
    FOR EACH ROW EXECUTE FUNCTION deletion_trail_immutable()`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS deletion_trail`.execute(db);
  await sql`DROP FUNCTION IF EXISTS deletion_trail_immutable()`.execute(db);
}
