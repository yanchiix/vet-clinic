/**
 * @fileoverview Застосування міграцій Kysely з `db/migrations`.
 */

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Kysely } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';

/** Завантажує міграції з `db/migrations` через file:// URL (сумісно з Windows). */
class FolderMigrationProvider implements MigrationProvider {
  readonly folder: string;
  constructor(folder: string) {
    this.folder = folder;
  }
  async getMigrations(): Promise<Record<string, Migration>> {
    const files = (await readdir(this.folder)).filter((f) => f.endsWith('.ts')).sort();
    const migrations: Record<string, Migration> = {};
    for (const file of files) {
      migrations[file.replace(/\.ts$/, '')] = await import(pathToFileURL(join(this.folder, file)).href);
    }
    return migrations;
  }
}

export const MIGRATIONS_FOLDER = join(import.meta.dirname, '..', '..', 'db', 'migrations');

// biome-ignore lint/suspicious/noExplicitAny: Kysely рекомендує Kysely<any> для міграцій, незалежних від поточної схеми
export async function migrateToLatest(db: Kysely<any>): Promise<string[]> {
  const migrator = new Migrator({ db, provider: new FolderMigrationProvider(MIGRATIONS_FOLDER) });
  const { error, results } = await migrator.migrateToLatest();
  if (error) throw error;
  return (results ?? []).filter((r) => r.status === 'Success').map((r) => r.migrationName);
}
