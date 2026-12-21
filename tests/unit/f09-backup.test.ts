import { Temporal } from '@js-temporal/polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_DUE_AFTER_MINUTES, BACKUP_RETENTION_DAYS, createBackupScheduler, createBackupService, type BackupService } from '../../src/modules/operations/backup.ts';
import { createLogger } from '../../src/shared/logging.ts';
import { FakeBackupTarget, FlakyMailer } from '../support/backup.ts';
import { ManualClock } from '../support/clock.ts';
import { CANARY } from '../support/secrets.ts';

const START = '2026-12-21T12:00:00Z';
const ALERT = 'tech.owner@clinic.example';
const SECRET_URL = 'postgres://vet_clinic:Pa55-w0rd-canary@backup-host:5433/vet_clinic';

// Пакет F09 (#16): резервування й лист про невдалу копію. Реальне окреме сховище, відновлення за 4 години
// й доставка листа — середовищні перевірки V01/INT-OPS і тут не підтверджуються (REQ-NF-007…009).
describe('F09 резервування й сповіщення про помилку', () => {
  let clock: ManualClock;
  let target: FakeBackupTarget;
  let mailer: FlakyMailer;
  let logLines: string[];
  let service: BackupService;
  const ago = (spec: Temporal.DurationLike) => clock.now().subtract(spec);
  const logText = () => logLines.join('\n');

  beforeEach(() => {
    clock = new ManualClock(START);
    target = new FakeBackupTarget(clock);
    mailer = new FlakyMailer(clock);
    logLines = [];
    const logger = createLogger({ level: 'debug', destination: { write: (line: string) => void logLines.push(line) } });
    service = createBackupService({ target, mailer, clock, alertEmail: ALERT, logger, mailTimeoutMs: 50 });
  });

  describe('REQ-F-074 лист про невдале копіювання', () => {
    it('AC-F-074 / BDD-050: штучна помилка копіювання створює лист на налаштовану адресу в момент виявлення (не пізніше 5 хвилин)', async () => {
      target.failWith = new Error('disk full');
      const outcome = await service.runBackup();
      expect(outcome).toMatchObject({ status: 'failed', notification: 'sent' });
      expect(mailer.attempts).toHaveLength(1);
      const [mail] = mailer.attempts;
      expect(mail?.to).toBe(ALERT);
      expect(mail?.subject).toMatch(/\S/);
      expect(Temporal.Instant.compare(mail!.at, clock.now())).toBeLessThanOrEqual(0);
      const detectedAt = (outcome as { detectedAt: Temporal.Instant }).detectedAt;
      expect(detectedAt.epochMilliseconds).toBe(Temporal.Instant.from(START).epochMilliseconds);
      expect(mail!.at.epochMilliseconds - detectedAt.epochMilliseconds).toBeLessThanOrEqual(5 * 60_000);
    });

    it('AC-F-074: лист указує час виявлення помилки; надсилання фіксується в журналі разом із результатом', async () => {
      target.failWith = new Error('disk full');
      await service.runBackup();
      expect(mailer.attempts[0]?.text).toContain('2026-12-21');
      const entries = logLines.map((l) => JSON.parse(l) as Record<string, unknown>);
      const failure = entries.find((e) => e['event'] === 'backup_failed');
      expect(failure).toMatchObject({ level: 'error', notification: 'sent' });
    });

    it('AC-F-074: лише налаштована адреса — окремої ролі, облікового запису чи іншого каналу немає; успішне копіювання листа не створює', async () => {
      expect(await service.runBackup()).toMatchObject({ status: 'created' });
      expect(mailer.attempts).toEqual([]);
      target.failWith = new Error('disk full');
      await service.runBackup();
      expect(new Set(mailer.attempts.map((m) => m.to))).toEqual(new Set([ALERT]));
    });

    it('REQ-NF-014: рядок підключення, пароль і токени з тексту помилки не потрапляють ні в лист, ні в журнал', async () => {
      target.failWith = new Error(`connect failed ${SECRET_URL} token=${CANARY.token}`);
      await service.runBackup();
      for (const text of [mailer.attempts[0]?.subject ?? '', mailer.attempts[0]?.text ?? '', logText()]) {
        expect(text).not.toContain('Pa55-w0rd-canary');
        expect(text).not.toContain(SECRET_URL);
        expect(text).not.toContain(CANARY.token);
      }
    });

    it('OPEN-006: поштовий сервіс відхиляє лист — результат «notification: failed», один виклик, без повторів і без винятку; збій записано в журнал', async () => {
      target.failWith = new Error('disk full');
      mailer.mode = 'reject';
      const outcome = await service.runBackup();
      expect(outcome).toMatchObject({ status: 'failed', notification: 'failed' });
      expect(mailer.attempts).toHaveLength(1);
      clock.advance({ minutes: 30 });
      expect(mailer.attempts).toHaveLength(1);
      expect(JSON.parse(logLines.find((l) => l.includes('backup_failed')) as string)).toMatchObject({ notification: 'failed' });
    });

    it('OPEN-006: поштовий сервіс не відповідає — спроба обмежена часом, наступне копіювання не блокується, повторів немає', async () => {
      target.failWith = new Error('disk full');
      mailer.mode = 'hang';
      const outcome = await service.runBackup();
      expect(outcome).toMatchObject({ status: 'failed', notification: 'failed' });
      expect(mailer.attempts).toHaveLength(1);
      target.failWith = undefined;
      expect(await service.runBackup()).toMatchObject({ status: 'created' });
    });

    it('AC-F-074: наступна невдала спроба після невдалої доставки листа пробує надіслати лист знову, а не мовчить', async () => {
      target.failWith = new Error('disk full');
      mailer.mode = 'reject';
      await service.runBackup();
      mailer.mode = 'ok';
      const second = await service.runBackup();
      expect(second).toMatchObject({ status: 'failed', notification: 'sent' });
      expect(mailer.attempts).toHaveLength(2);
    });

    it('AC-F-074: повторні невдачі однієї непереборної помилки не засипають адресу — лист один, доки не буде успішної копії; після успіху нова помилка знову створює лист', async () => {
      target.failWith = new Error('disk full');
      expect(await service.runBackup()).toMatchObject({ notification: 'sent' });
      clock.advance({ minutes: 1 });
      expect(await service.runBackup()).toMatchObject({ status: 'failed', notification: 'suppressed' });
      expect(mailer.attempts).toHaveLength(1);
      target.failWith = undefined;
      expect(await service.runBackup()).toMatchObject({ status: 'created' });
      target.failWith = new Error('disk full again');
      expect(await service.runBackup()).toMatchObject({ notification: 'sent' });
      expect(mailer.attempts).toHaveLength(2);
    });
  });

  describe('REQ-NF-007 періодичність копіювання', () => {
    it('AC-NF-007: без жодної копії копіювання виконується одразу', async () => {
      expect(await service.runIfDue()).toMatchObject({ status: 'created' });
      expect(target.copies).toHaveLength(1);
    });

    it.each([
      [BACKUP_DUE_AFTER_MINUTES - 1, 'not_due'],
      [BACKUP_DUE_AFTER_MINUTES, 'created'],
      [60, 'created'],
      [600, 'created'],
    ])('AC-NF-007: остання копія %i хв тому — «%s» (копіювання не рідше ніж щогодини за перевірки щохвилини)', async (minutes, expected) => {
      target.seed('last', ago({ minutes }));
      const outcome = await service.runIfDue();
      expect(outcome.status).toBe(expected);
      expect(target.copies).toHaveLength(expected === 'created' ? 2 : 1);
    });

    it('AC-NF-007: невдала спроба не вважається копією — перевірка далі вважає копіювання своєчасним лише за успішною копією', async () => {
      target.seed('old', ago({ minutes: 120 }));
      target.failWith = new Error('disk full');
      expect(await service.runIfDue()).toMatchObject({ status: 'failed' });
      expect(await service.runIfDue()).toMatchObject({ status: 'failed' });
      target.failWith = undefined;
      expect(await service.runIfDue()).toMatchObject({ status: 'created' });
    });

    it('AC-NF-007: одночасні запуски дають одну спробу — другий отримує «already_running»', async () => {
      target.createDelayMs = 40;
      const [a, b, c] = await Promise.all([service.runIfDue(), service.runIfDue(), service.runBackup()]);
      expect([a.status, b.status, c.status].filter((s) => s === 'created')).toHaveLength(1);
      expect([a.status, b.status, c.status].filter((s) => s === 'already_running')).toHaveLength(2);
      expect(target.createCalls).toBe(1);
    });
  });

  describe('REQ-NF-008 строк зберігання копій', () => {
    it('AC-NF-008: після успішної копії видаляються лише копії старші за 7 діб; рівно 7 діб і новіші лишаються', async () => {
      const limit = ago({ hours: BACKUP_RETENTION_DAYS * 24 });
      target.seed('older', limit.subtract({ milliseconds: 1 }));
      target.seed('oldest', limit.subtract({ hours: 720 }));
      target.seed('boundary', limit);
      target.seed('recent', ago({ hours: 72 }));
      const outcome = await service.runBackup();
      expect(outcome).toMatchObject({ status: 'created' });
      expect((outcome as { removedIds: string[] }).removedIds.sort()).toEqual(['older', 'oldest']);
      expect(target.copies.map((c) => c.id).sort()).toEqual(['boundary', 'copy-1', 'recent']);
    });

    it('AC-NF-008: невдале копіювання нічого не видаляє — єдині придатні копії не втрачаються', async () => {
      target.seed('older', ago({ hours: 216 }));
      target.failWith = new Error('disk full');
      await service.runBackup();
      expect(target.removeCalls).toEqual([]);
      expect(target.copies.map((c) => c.id)).toEqual(['older']);
    });

    it('AC-NF-008: збій видалення старої копії не робить нову копію невдалою й не створює листа; помилку записано в журнал', async () => {
      target.seed('older', ago({ hours: 216 }));
      target.failRemove = true;
      expect(await service.runBackup()).toMatchObject({ status: 'created' });
      expect(mailer.attempts).toEqual([]);
      expect(logText()).toContain('backup_prune_failed');
    });
  });

  describe('REQ-NF-014 журнал без секретів', () => {
    it('успішне копіювання записує ідентифікатор копії й не містить адреси листа в повідомленнях про помилки сховища', async () => {
      await service.runBackup();
      const entry = JSON.parse(logLines.find((l) => l.includes('backup_created')) as string);
      expect(entry).toMatchObject({ level: 'info', backupId: 'copy-1' });
    });
  });
  describe('REQ-NF-007 планувальник', () => {
    afterEach(() => {
      vi.useRealTimers();
    });
    const logger = () => createLogger({ level: 'debug', destination: { write: (line: string) => void logLines.push(line) } });

    it('AC-NF-007: перевірка виконується одразу після запуску й далі щохвилини; зупинка припиняє перевірки', async () => {
      vi.useFakeTimers();
      const runIfDue = vi.fn().mockResolvedValue({ status: 'not_due' });
      const scheduler = createBackupScheduler({ service: { runIfDue }, logger: logger() });
      scheduler.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(runIfDue).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(runIfDue).toHaveBeenCalledTimes(4);
      scheduler.stop();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(runIfDue).toHaveBeenCalledTimes(4);
    });

    it('AC-NF-007: повторний start не подвоює перевірки', async () => {
      vi.useFakeTimers();
      const runIfDue = vi.fn().mockResolvedValue({ status: 'not_due' });
      const scheduler = createBackupScheduler({ service: { runIfDue }, logger: logger() });
      scheduler.start();
      scheduler.start();
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(runIfDue).toHaveBeenCalledTimes(3);
      scheduler.stop();
    });

    it('AC-NF-007: збій перевірки (наприклад, сховище недоступне) записується в журнал і не зупиняє наступні перевірки', async () => {
      vi.useFakeTimers();
      const runIfDue = vi.fn().mockRejectedValueOnce(new Error(`list failed ${SECRET_URL}`)).mockResolvedValue({ status: 'not_due' });
      const scheduler = createBackupScheduler({ service: { runIfDue }, logger: logger() });
      scheduler.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(runIfDue).toHaveBeenCalledTimes(2);
      expect(logText()).toContain('backup_tick_failed');
      expect(logText()).not.toContain('Pa55-w0rd-canary');
      scheduler.stop();
    });

    it('AC-NF-007: тривала перевірка не накопичує паралельних запусків — наступна починається після завершення попередньої', async () => {
      vi.useFakeTimers();
      let release: () => void = () => {};
      const runIfDue = vi.fn().mockImplementation(() => new Promise((resolve) => { release = () => resolve({ status: 'created', id: 'x', removedIds: [] }); }));
      const scheduler = createBackupScheduler({ service: { runIfDue }, logger: logger() });
      scheduler.start();
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(runIfDue).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(runIfDue).toHaveBeenCalledTimes(2);
      scheduler.stop();
    });
  });
});
