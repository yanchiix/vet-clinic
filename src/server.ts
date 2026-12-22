/**
 * @fileoverview Точка входу API: конфігурація з оточення, БД, журнал, резервування, коректне завершення.
 */

import { existsSync } from 'node:fs';
import { pino } from 'pino';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDockerPgTools, createLocalBackupTarget } from './integrations/local-backup.ts';
import { createLocalFileStorage } from './integrations/local-file-storage.ts';
import { unavailableMailer } from './integrations/ports.ts';
import { createBackupScheduler, createBackupService } from './modules/operations/backup.ts';
import { systemClock } from './shared/clock.ts';
import { createDb } from './shared/db.ts';
import { createLogger } from './shared/logging.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const config = loadConfig(process.env);
const logger = createLogger({
  level: config.logLevel,
  destination: pino.multistream([
    { stream: process.stdout },
    { stream: pino.destination({ dest: config.logFile, mkdir: true, append: true }) },
  ]),
});
const db = createDb(config.databaseUrl);
// SMS-адаптер підключається після DEP-002; до того надсилання відхиляється (REQ-F-073).
// Резервування (F09): локальний адаптер pg_dump/pg_restore у контейнері Docker; пошта — до підключення DEP-002 недоступна,
// тому невдача копіювання фіксується в журналі без доставки листа.
const stopBackups = startBackups();
const app = await buildApp({ logger, clock: systemClock, db, smsCodeSecret: config.smsCodeSecret, files: createLocalFileStorage(config.filesDir) });

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutdown');
  stopBackups();
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
logger.info({ host: config.host, port: config.port }, 'server started');

function startBackups(): () => void {
  if (!config.backup) return () => {};
  const container = process.env['BACKUP_PG_DOCKER_CONTAINER'];
  if (!container) throw new Error('BACKUP_PG_DOCKER_CONTAINER не задано: потрібне для локального адаптера резервування');
  const url = new URL(config.databaseUrl);
  const target = createLocalBackupTarget({
    dir: config.backup.dir,
    filesDir: config.filesDir,
    database: url.pathname.slice(1),
    pg: createDockerPgTools({ container, user: decodeURIComponent(url.username) }),
    clock: systemClock,
  });
  const service = createBackupService({ target, mailer: unavailableMailer, clock: systemClock, alertEmail: config.backup.alertEmail, logger });
  const scheduler = createBackupScheduler({ service, logger });
  scheduler.start();
  return () => scheduler.stop();
}
