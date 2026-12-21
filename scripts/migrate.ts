import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config.ts';
import { createDb } from '../src/shared/db.ts';
import { migrateToLatest } from '../src/shared/migrations.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const db = createDb(loadConfig(process.env).databaseUrl, 1);
try {
  const applied = await migrateToLatest(db);
  console.log(applied.length ? `Застосовано міграції: ${applied.join(', ')}` : 'Схема актуальна');
} finally {
  await db.destroy();
}
