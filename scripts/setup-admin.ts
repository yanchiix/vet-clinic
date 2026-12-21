import { existsSync } from 'node:fs';
import { loadConfig } from '../src/config.ts';
import { createFirstAdministrator, SetupRejectedError } from '../src/modules/staff/bootstrap.ts';
import { systemClock } from '../src/shared/clock.ts';
import { createDb } from '../src/shared/db.ts';

// Початкове налаштування (REQ-F-012): npm run setup:admin -- <логін>.
// Токен посилання виводиться лише в консоль оператора, не в журнал застосунку.
const login = process.argv[2];
if (!login) {
  console.error('Вкажіть логін першого адміністратора: npm run setup:admin -- <логін>');
  process.exit(2);
}
if (existsSync('.env')) process.loadEnvFile('.env');
const db = createDb(loadConfig(process.env).databaseUrl, 1);
try {
  const result = await createFirstAdministrator({ db, clock: systemClock }, login);
  console.log(`Створено адміністратора ${login}.`);
  console.log(`Одноразовий токен для встановлення пароля (чинний до ${result.passwordLink.expiresAt}):`);
  console.log(result.passwordLink.token);
} catch (error) {
  console.error(error instanceof SetupRejectedError ? error.message : 'Не вдалося виконати початкове налаштування.');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
