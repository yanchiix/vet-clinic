import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createDb } from '../../src/shared/db.ts';
import { migrateToLatest } from '../../src/shared/migrations.ts';
import { analyzeLog, formatSummary } from '../../scripts/log-analysis.ts';
import { TEST_LOG_FILE, testDatabaseUrl } from './env.ts';
import { TEST_CANARIES } from './secrets.ts';

/** Перед прогоном: чистий журнал і актуальна схема тестової БД. Після: аналіз журналу. */
export default async function setup(): Promise<() => Promise<void>> {
  mkdirSync(dirname(TEST_LOG_FILE), { recursive: true });
  writeFileSync(TEST_LOG_FILE, '');
  const db = createDb(testDatabaseUrl(), 1);
  try {
    await migrateToLatest(db);
  } finally {
    await db.destroy();
  }

  return async () => {
    const summary = analyzeLog(readFileSync(TEST_LOG_FILE, 'utf8'), TEST_CANARIES);
    console.log(`\nАналіз журналу ${TEST_LOG_FILE}:\n${formatSummary(summary)}`);
    if (summary.findings.length > 0 || summary.invalidLines > 0) {
      throw new Error('Аналіз журналу виявив порушення — див. звіт вище');
    }
  };
}
