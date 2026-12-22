/**
 * @fileoverview Планування й контроль резервного копіювання, лист про інцидент (F09).
 */

import { Temporal } from '@js-temporal/polyfill';
import type { Mailer } from '../../integrations/ports.ts';
import type { Clock } from '../../shared/clock.ts';
import type { AppLogger } from '../../shared/logging.ts';
import { toLocalIso } from '../appointments/time.ts';

/** Резервна копія в окремому сховищі (REQ-NF-008). */
export interface BackupCopy {
  id: string;
  createdAt: Temporal.Instant;
}

/** Межа окремого сховища: створення узгодженої копії даних і вкладень, перелік і видалення. */
export interface BackupTarget {
  create(): Promise<{ id: string }>;
  list(): Promise<BackupCopy[]>;
  remove(id: string): Promise<void>;
}

export type BackupOutcome =
  | { status: 'created'; id: string; removedIds: string[] }
  | { status: 'failed'; detectedAt: Temporal.Instant; notification: 'sent' | 'failed' | 'suppressed' }
  | { status: 'already_running' }
  | { status: 'not_due' };

export interface BackupServiceDeps {
  target: BackupTarget;
  mailer: Mailer;
  clock: Clock;
  /** Адреса відповідальної технічної особи з налаштувань розгортання (REQ-F-074). */
  alertEmail: string;
  logger: AppLogger;
  /** Граничне очікування поштового сервісу; після нього спроба вважається невдалою без повторів. */
  mailTimeoutMs?: number;
}

export interface BackupService {
  /** Одна спроба копіювання; невдача запускає лист (REQ-F-074). */
  runBackup(): Promise<BackupOutcome>;
  /** Запускає копіювання, лише коли від останньої успішної копії минуло достатньо часу (REQ-NF-007). */
  runIfDue(): Promise<BackupOutcome>;
}

/** Копіювання не рідше ніж щогодини: перевірка щохвилини, копія «до строку» за 59 хвилин. */
export const BACKUP_DUE_AFTER_MINUTES = 59;
/** Строк зберігання копій (REQ-NF-008). */
export const BACKUP_RETENTION_DAYS = 7;

const MINUTE_MS = 60_000;
const DEFAULT_MAIL_TIMEOUT_MS = 30_000;

/**
 * Сервіс копіювання: одна копія одночасно, один лист на інцидент, без повторів (OPEN-006).
 */
export function createBackupService(deps: BackupServiceDeps): BackupService {
  const { target, mailer, clock, alertEmail, logger } = deps;
  const mailTimeoutMs = deps.mailTimeoutMs ?? DEFAULT_MAIL_TIMEOUT_MS;
  let running = false;
  /** Лист про поточний інцидент уже доставлено: нових листів до першої успішної копії не надсилається. */
  let incidentNotified = false;

  /** Одна спроба листа з обмеженим очікуванням; без повторів і без іншого каналу (OPEN-006). */
  async function notify(detectedAt: Temporal.Instant): Promise<'sent' | 'failed'> {
    const subject = 'Помилка резервного копіювання';
    // Текст помилки сховища не вноситься: у ньому можуть бути рядки підключення (REQ-NF-014).
    const text = `Резервне копіювання не виконано. Час виявлення: ${toLocalIso(detectedAt)} (Europe/Kyiv). Деталі — у журналі застосунку.`;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        mailer.send(alertEmail, subject, text),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), mailTimeoutMs);
        }),
      ]);
      return 'sent';
    } catch {
      return 'failed';
    } finally {
      clearTimeout(timer);
    }
  }

  async function prune(): Promise<string[]> {
    const removed: string[] = [];
    try {
      const cutoff = clock.now().subtract({ hours: BACKUP_RETENTION_DAYS * 24 });
      for (const copy of await target.list()) {
        if (Temporal.Instant.compare(copy.createdAt, cutoff) >= 0) continue;
        await target.remove(copy.id);
        removed.push(copy.id);
      }
    } catch (error) {
      logger.warn({ event: 'backup_prune_failed', errorName: errorName(error) }, 'backup prune failed');
    }
    return removed;
  }

  async function runBackup(): Promise<BackupOutcome> {
    if (running) return { status: 'already_running' };
    running = true;
    try {
      try {
        const { id } = await target.create();
        incidentNotified = false;
        // Видалення лише після успішної копії: єдині придатні копії не втрачаються (REQ-NF-008).
        const removedIds = await prune();
        logger.info({ event: 'backup_created', backupId: id, removedCount: removedIds.length }, 'backup created');
        return { status: 'created', id, removedIds };
      } catch (error) {
        const detectedAt = clock.now();
        const notification = incidentNotified ? 'suppressed' : await notify(detectedAt);
        if (notification === 'sent') incidentNotified = true;
        logger.error({ event: 'backup_failed', errorName: errorName(error), notification }, 'backup failed');
        return { status: 'failed', detectedAt, notification };
      }
    } finally {
      running = false;
    }
  }

  async function runIfDue(): Promise<BackupOutcome> {
    if (running) return { status: 'already_running' };
    const copies = await target.list();
    const latest = copies.reduce<Temporal.Instant | undefined>((acc, c) => (acc === undefined || Temporal.Instant.compare(c.createdAt, acc) > 0 ? c.createdAt : acc), undefined);
    if (latest !== undefined && clock.now().epochMilliseconds - latest.epochMilliseconds < BACKUP_DUE_AFTER_MINUTES * MINUTE_MS) return { status: 'not_due' };
    return runBackup();
  }

  return { runBackup, runIfDue };
}

/** Лише клас помилки: повідомлення сховища можуть містити рядки підключення, паролі чи токени (REQ-NF-014). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'UnknownError');

export interface BackupScheduler {
  /** Перша перевірка одразу, далі через кожен інтервал; повторний виклик не додає таймер. */
  start(): void;
  stop(): void;
}

/** Щохвилинна перевірка «чи час копіювати» (REQ-NF-007): збій перевірки не зупиняє планувальник, запусків не накопичується. */
export function createBackupScheduler(deps: { service: Pick<BackupService, 'runIfDue'>; logger: AppLogger; intervalMs?: number }): BackupScheduler {
  const intervalMs = deps.intervalMs ?? MINUTE_MS;
  let timer: NodeJS.Timeout | undefined;
  let busy = false;

  async function tick(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await deps.service.runIfDue();
    } catch (error) {
      deps.logger.error({ event: 'backup_tick_failed', errorName: errorName(error) }, 'backup check failed');
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (timer) return;
      void tick();
      timer = setInterval(() => void tick(), intervalMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
