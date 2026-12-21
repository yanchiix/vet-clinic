import { sql, type Kysely } from 'kysely';

/**
 * Робочі облікові записи (REQ-F-012, 013, 018) та одноразові посилання для пароля (REQ-F-014).
 * Унікальність логіна без регістру й одне чинне посилання на працівника забезпечує БД.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE staff_account (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      login text NOT NULL CHECK (login ~ '^[A-Za-z0-9._-]{3,50}$'),
      role text NOT NULL CHECK (role IN ('administrator', 'veterinarian')),
      blocked boolean NOT NULL DEFAULT false,
      password_hash text,
      created_at timestamptz NOT NULL
    )`.execute(db);
  await sql`CREATE UNIQUE INDEX staff_account_login_ci ON staff_account (lower(login))`.execute(db);

  await sql`
    CREATE TABLE staff_password_link (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      staff_id uuid NOT NULL REFERENCES staff_account (id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      revoked_at timestamptz,
      CHECK (expires_at > created_at)
    )`.execute(db);
  await sql`
    CREATE UNIQUE INDEX staff_password_link_one_open ON staff_password_link (staff_id)
    WHERE used_at IS NULL AND revoked_at IS NULL`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS staff_password_link`.execute(db);
  await sql`DROP TABLE IF EXISTS staff_account`.execute(db);
}
