import { sql, type Kysely } from 'kysely';

/**
 * Картки тварин (REQ-F-019–023) і пропозиції змін (REQ-F-026–029, 080).
 * Унікальність мікрочипа, взаємовиключність породи й народження та одна нерозглянута
 * пропозиція на тварину забезпечує БД (REQ-F-020, 026, 029), а не лише код.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE pet (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      current_owner_id uuid REFERENCES client_profile (id) ON DELETE RESTRICT,
      name text NOT NULL CHECK (length(name) > 0),
      species text NOT NULL CHECK (length(species) > 0),
      sex text NOT NULL CHECK (sex IN ('Самець', 'Самка', 'Невідомо')),
      breed text CHECK (breed IS NULL OR length(breed) > 0),
      breed_unknown boolean NOT NULL DEFAULT false,
      birth_date date,
      birth_year integer,
      birth_unknown boolean NOT NULL DEFAULT false,
      passport_number text,
      microchip text UNIQUE CHECK (microchip ~ '^[0-9]{15}$'),
      data_confirmed boolean NOT NULL,
      verification_explanation text,
      created_at timestamptz NOT NULL,
      CHECK ((breed IS NOT NULL) <> breed_unknown),
      CHECK ((birth_date IS NOT NULL)::int + (birth_year IS NOT NULL)::int + birth_unknown::int = 1)
    )`.execute(db);
  await sql`CREATE INDEX pet_owner ON pet (current_owner_id)`.execute(db);
  await sql`CREATE INDEX pet_name_lower ON pet (lower(name))`.execute(db);

  await sql`
    CREATE TABLE pet_change_proposal (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pet_id uuid NOT NULL REFERENCES pet (id) ON DELETE CASCADE,
      proposed_data jsonb NOT NULL,
      decision text CHECK (decision IN ('approved', 'rejected')),
      rejection_reason text,
      created_at timestamptz NOT NULL,
      decided_at timestamptz,
      decided_by uuid,
      CHECK ((decision IS NULL) = (decided_at IS NULL)),
      CHECK (decision IS DISTINCT FROM 'rejected' OR length(rejection_reason) > 0)
    )`.execute(db);
  await sql`CREATE INDEX pet_change_proposal_pet ON pet_change_proposal (pet_id, created_at)`.execute(db);
  await sql`CREATE UNIQUE INDEX pet_change_proposal_one_pending ON pet_change_proposal (pet_id) WHERE decision IS NULL`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS pet_change_proposal`.execute(db);
  await sql`DROP TABLE IF EXISTS pet`.execute(db);
}
