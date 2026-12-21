import { existsSync } from 'node:fs';
import { pino } from 'pino';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createLocalFileStorage } from './integrations/local-file-storage.ts';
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
const app = await buildApp({ logger, clock: systemClock, db, smsCodeSecret: config.smsCodeSecret, files: createLocalFileStorage(config.filesDir) });

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutdown');
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
logger.info({ host: config.host, port: config.port }, 'server started');
