import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';

const base = { DATABASE_URL: 'postgres://u:p@127.0.0.1:5433/db', SMS_CODE_SECRET: 'x'.repeat(43) };

// F09: налаштування розгортання для резервування (REQ-F-074, REQ-NF-008); значення за замовчуванням не вигадуються.
describe('F09 конфігурація резервування', () => {
  it('REQ-NF-008: без BACKUP_DIR резервування не налаштовано — конфігурація без розділу backup', () => {
    expect(loadConfig(base).backup).toBeUndefined();
  });

  it('REQ-F-074: BACKUP_DIR разом із коректною BACKUP_ALERT_EMAIL задає сховище й адресу відповідальної особи', () => {
    expect(loadConfig({ ...base, BACKUP_DIR: '/mnt/backup', BACKUP_ALERT_EMAIL: 'tech.owner@clinic.example' }).backup).toEqual({ dir: '/mnt/backup', alertEmail: 'tech.owner@clinic.example' });
  });

  it.each([
    ['відсутня', undefined],
    ['порожня', ''],
    ['без домену', 'tech.owner'],
    ['з пробілами', 'tech owner@clinic.example'],
  ])('REQ-F-074: за налаштованого сховища адреса %s відхиляється — розгортання не запускається без адресата листа', (_name, value) => {
    const env = { ...base, BACKUP_DIR: '/mnt/backup', ...(value === undefined ? {} : { BACKUP_ALERT_EMAIL: value }) };
    expect(() => loadConfig(env)).toThrow(/BACKUP_ALERT_EMAIL/);
  });

  it('REQ-F-074: адреса без сховища не вмикає резервування мовчки — помилка конфігурації з BACKUP_DIR', () => {
    expect(() => loadConfig({ ...base, BACKUP_ALERT_EMAIL: 'tech.owner@clinic.example' })).toThrow(/BACKUP_DIR/);
  });
});
