export interface AppConfig {
  databaseUrl: string;
  smsCodeSecret: string;
  host: string;
  port: number;
  logLevel: string;
  logFile: string;
  /** Каталог локального сховища вкладень (поза репозиторієм). */
  filesDir: string;
  /** Резервування (F09): задане лише за налаштованого окремого сховища й адреси відповідальної особи. */
  backup?: { dir: string; alertEmail: string };
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Змінну оточення ${name} не задано`);
  return value;
}

/** Конфігурація з оточення (DEP-005: секрети лише з оточення, без значень за замовчуванням). */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const smsCodeSecret = required(env, 'SMS_CODE_SECRET');
  if (Buffer.byteLength(smsCodeSecret) < 32) throw new Error('SMS_CODE_SECRET має містити щонайменше 32 байти');
  const port = Number(env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT має бути цілим числом 1–65535');
  const backupDir = env['BACKUP_DIR'];
  const alertEmail = env['BACKUP_ALERT_EMAIL'];
  if (backupDir && !(alertEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(alertEmail))) {
    throw new Error('BACKUP_ALERT_EMAIL має бути коректною адресою, якщо задано BACKUP_DIR');
  }
  if (!backupDir && alertEmail) throw new Error('BACKUP_ALERT_EMAIL без BACKUP_DIR: задайте BACKUP_DIR або приберіть адресу');
  return {
    databaseUrl: required(env, 'DATABASE_URL'),
    smsCodeSecret,
    host: env['HOST'] ?? '127.0.0.1',
    port,
    logLevel: env['LOG_LEVEL'] ?? 'info',
    logFile: env['LOG_FILE'] ?? 'var/log/app.log',
    filesDir: env['FILES_DIR'] ?? 'var/files',
    ...(backupDir && alertEmail ? { backup: { dir: backupDir, alertEmail } } : {}),
  };
}
