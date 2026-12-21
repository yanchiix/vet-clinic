import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';

const base = { DATABASE_URL: 'postgres://u:p@127.0.0.1:5433/db', SMS_CODE_SECRET: 'x'.repeat(43) };

// TEST-INFRA: конфігурація з оточення; секрети не мають значень за замовчуванням (DEP-005).
describe('TEST-INFRA конфігурація', () => {
  it('застосовує безпечні значення за замовчуванням', () => {
    expect(loadConfig(base)).toMatchObject({ host: '127.0.0.1', port: 3000, logLevel: 'info', logFile: 'var/log/app.log' });
  });

  it('вимагає DATABASE_URL', () => {
    expect(() => loadConfig({ SMS_CODE_SECRET: base.SMS_CODE_SECRET })).toThrow(/DATABASE_URL/);
  });

  it('вимагає SMS_CODE_SECRET щонайменше 32 байти', () => {
    expect(() => loadConfig({ DATABASE_URL: base.DATABASE_URL })).toThrow(/SMS_CODE_SECRET/);
    expect(() => loadConfig({ ...base, SMS_CODE_SECRET: 'short' })).toThrow(/SMS_CODE_SECRET/);
  });

  it('відхиляє некоректний порт', () => {
    expect(() => loadConfig({ ...base, PORT: '70000' })).toThrow(/PORT/);
  });
});
