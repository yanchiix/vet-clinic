import { sql, type Kysely } from 'kysely';

/**
 * Сеанси працівників (REQ-F-075, REQ-NF-012) і лічильник невдалих входів (REQ-NF-011).
 * Токен сеансу зберігається лише як SHA-256 (REQ-NF-014).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE staff_session (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      staff_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      last_seen_at timestamptz NOT NULL,
      ended_at timestamptz
    )`.execute(db);
  await sql`CREATE INDEX staff_session_open ON staff_session (staff_id) WHERE ended_at IS NULL`.execute(db);

  // Ключ — логін у нижньому регістрі незалежно від наявності облікового запису.
  await sql`
    CREATE TABLE login_throttle (
      login_key text PRIMARY KEY,
      failures integer NOT NULL CHECK (failures >= 0),
      locked_until timestamptz
    )`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS login_throttle`.execute(db);
  await sql`DROP TABLE IF EXISTS staff_session`.execute(db);
}
