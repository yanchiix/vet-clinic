// Тестовий сервер E2E: справжній backend + тестова БД + заміна SMS + керований годинник.
// Призначений лише для Playwright: не імпортується з src/, не входить у збірку, для запуску
// потрібні E2E=1 і тестова БД (ім’я містить "test"); конфігурація production його не використовує.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { Temporal } from '@js-temporal/polyfill';
import { sql } from 'kysely';
import { pino } from 'pino';
import { buildApp } from '../../src/app.ts';
import { createLocalFileStorage } from '../../src/integrations/local-file-storage.ts';
import { createFirstAdministrator } from '../../src/modules/staff/bootstrap.ts';
import { createDb } from '../../src/shared/db.ts';
import { createLogger } from '../../src/shared/logging.ts';
import { migrateToLatest } from '../../src/shared/migrations.ts';
import { ManualClock } from '../../tests/support/clock.ts';
import { FakeSmsGateway, SequentialSmsCodes } from '../../tests/support/fakes.ts';

const root = join(import.meta.dirname, '..', '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
if (process.env['E2E'] !== '1') throw new Error('E2E-сервер запускається лише з E2E=1');
const databaseUrl = process.env['TEST_DATABASE_URL'];
if (!databaseUrl || !/test/i.test(new URL(databaseUrl).pathname)) throw new Error('E2E-сервер потребує тестової БД (TEST_DATABASE_URL з "test" в імені)');

export const ADMIN = { login: 'admin.e2e', password: 'e2e-пароль-адміністратора-1' };
const port = Number(process.env['E2E_API_PORT'] ?? 3100);
const filesDir = join(root, 'var', 'e2e-files');

const db = createDb(databaseUrl);
await migrateToLatest(db);
const clock = new ManualClock(Temporal.Now.instant().toString());
const sms = new FakeSmsGateway();
const sink = new Writable({ write: (_c, _e, done) => done() });
const logger = createLogger({ level: 'warn', destination: pino.multistream([{ stream: sink }]) });
const app = await buildApp({
  logger,
  clock,
  db,
  sms,
  smsCodeSecret: 'e2e-only-sms-code-secret-0123456789abcdef',
  smsCodes: new SequentialSmsCodes().next,
  files: createLocalFileStorage(filesDir),
});

async function reset() {
  const { rows } = await sql<{ tablename: string }>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE 'kysely_migration%'`.execute(db);
  if (rows.length) await sql.raw(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`).execute(db);
  rmSync(filesDir, { recursive: true, force: true });
  mkdirSync(filesDir, { recursive: true });
  sms.reset();
  clock.set(Temporal.Now.instant().toString());
  const first = await createFirstAdministrator({ db, clock }, ADMIN.login);
  const set = await app.inject({ method: 'POST', url: '/auth/staff-password-links/confirmation', payload: { token: first.passwordLink.token, password: ADMIN.password } });
  if (set.statusCode !== 204) throw new Error(`Не вдалося задати пароль адміністратора: ${set.statusCode}`);
}

app.get('/__test/health', async () => ({ ok: true }));
app.post('/__test/reset', async () => (await reset(), { admin: ADMIN }));
app.get('/__test/sms-code', async (request, reply) => {
  const phone = (request.query as { phone?: string }).phone ?? '';
  try {
    return { code: sms.lastCode(phone) };
  } catch {
    return reply.code(404).send({ code: 'not_found', message: 'Немає коду' });
  }
});
app.post('/__test/advance', async (request) => {
  const { minutes } = request.body as { minutes: number };
  clock.advance({ minutes });
  return { now: clock.now().toString() };
});

await reset();
await app.listen({ host: '127.0.0.1', port });
console.log(`E2E API: http://127.0.0.1:${port}`);
