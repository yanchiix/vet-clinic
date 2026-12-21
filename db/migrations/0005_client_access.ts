import { sql, type Kysely } from 'kysely';

/**
 * Профілі клієнтів (REQ-F-001, 002), запрошення для пароля (REQ-F-004) і сеанси клієнтів
 * (REQ-F-005, 075, REQ-NF-012). Один нормалізований номер — один профіль: унікальність і
 * формат забезпечує БД. Токени запрошень і сеансів зберігаються лише як SHA-256 (REQ-NF-014).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE client_profile (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      first_name text NOT NULL CHECK (length(first_name) > 0),
      last_name text NOT NULL CHECK (length(last_name) > 0),
      phone text NOT NULL UNIQUE CHECK (phone ~ '^\\+380[0-9]{9}$'),
      email text,
      password_hash text,
      created_at timestamptz NOT NULL
    )`.execute(db);

  await sql`
    CREATE TABLE client_invitation (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      revoked_at timestamptz,
      CHECK (expires_at > created_at)
    )`.execute(db);
  await sql`
    CREATE UNIQUE INDEX client_invitation_one_open ON client_invitation (client_id)
    WHERE used_at IS NULL AND revoked_at IS NULL`.execute(db);

  await sql`
    CREATE TABLE client_session (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      client_id uuid NOT NULL REFERENCES client_profile (id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      last_seen_at timestamptz NOT NULL,
      ended_at timestamptz
    )`.execute(db);
  await sql`CREATE INDEX client_session_open ON client_session (client_id) WHERE ended_at IS NULL`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS client_session`.execute(db);
  await sql`DROP TABLE IF EXISTS client_invitation`.execute(db);
  await sql`DROP TABLE IF EXISTS client_profile`.execute(db);
}
