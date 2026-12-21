import { Writable } from 'node:stream';
import { pino } from 'pino';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '../../src/shared/db.ts';
import { buildApp, type Handlers } from '../../src/app.ts';
import { createLogger, type AppLogger } from '../../src/shared/logging.ts';
import { ManualClock } from './clock.ts';
import { FakeFileStorage, FakeSmsGateway, SequentialSmsCodes } from './fakes.ts';
import { TEST_LOG_FILE } from './env.ts';

/** Тестовий секрет HMAC для SMS-кодів (не збігається з робочим значенням із .env). */
export const TEST_SMS_CODE_SECRET = 'test-only-sms-code-secret-0123456789abcdef';

export interface TestApp {
  app: FastifyInstance;
  logger: AppLogger;
  clock: ManualClock;
  sms: FakeSmsGateway;
  /** Записи журналу цього застосунку (ті самі, що потрапляють у var/log/test.log). */
  logRecords(): Record<string, any>[];
}

export async function createTestApp(
  options: { handlers?: Handlers; clock?: ManualClock; db?: Kysely<Database>; smsTimeoutMs?: number; files?: FakeFileStorage } = {},
): Promise<TestApp> {
  const lines: string[] = [];
  const memory = new Writable({
    write(chunk, _encoding, done) {
      lines.push(...String(chunk).split('\n').filter(Boolean));
      done();
    },
  });
  const file = pino.destination({ dest: TEST_LOG_FILE, sync: true, mkdir: true, append: true });
  const logger = createLogger({ level: 'info', destination: pino.multistream([{ stream: file }, { stream: memory }]) });
  const clock = options.clock ?? new ManualClock('2026-12-21T08:00:00Z');
  const sms = new FakeSmsGateway();
  // Порт сховища файлів з’явиться в AppDeps разом із F05; spread не підпадає під перевірку зайвих полів.
  const portsUnderTest = options.files ? { files: options.files } : {};
  const app = await buildApp({
    ...portsUnderTest,
    logger,
    clock,
    sms,
    smsCodeSecret: TEST_SMS_CODE_SECRET,
    // Детерміновані коди; t.sms.reset() їх не скидає, тож усі коди застосунку різні.
    smsCodes: new SequentialSmsCodes().next,
    ...(options.smsTimeoutMs === undefined ? {} : { smsTimeoutMs: options.smsTimeoutMs }),
    ...(options.db ? { db: options.db } : {}),
    ...(options.handlers ? { handlers: options.handlers } : {}),
  });
  await app.ready();
  return { app, logger, clock, sms, logRecords: () => lines.map((l) => JSON.parse(l)) };
}
