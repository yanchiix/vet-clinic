import type { Kysely } from 'kysely';
import type { Clock } from '../shared/clock.ts';
import type { Database } from '../shared/db.ts';

export interface ModuleDeps {
  db: Kysely<Database>;
  clock: Clock;
}
