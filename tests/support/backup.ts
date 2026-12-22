import type { Temporal } from '@js-temporal/polyfill';
import type { Mailer } from '../../src/integrations/ports.ts';
import type { BackupCopy, BackupTarget } from '../../src/modules/operations/backup.ts';
import type { Clock } from '../../src/shared/clock.ts';

/** Окреме сховище в пам’яті; час створення — з керованого годинника. */
export class FakeBackupTarget implements BackupTarget {
  readonly copies: BackupCopy[] = [];
  readonly removeCalls: string[] = [];
  createCalls = 0;
  failWith: Error | undefined;
  failRemove = false;
  /** Затримка створення — для перевірки одночасних запусків. */
  createDelayMs = 0;
  private counter = 0;

  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  async create(): Promise<{ id: string }> {
    this.createCalls += 1;
    if (this.createDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.createDelayMs));
    if (this.failWith) throw this.failWith;
    this.counter += 1;
    const copy = { id: `copy-${this.counter}`, createdAt: this.clock.now() };
    this.copies.push(copy);
    return { id: copy.id };
  }

  async list(): Promise<BackupCopy[]> {
    return [...this.copies];
  }

  async remove(id: string): Promise<void> {
    this.removeCalls.push(id);
    if (this.failRemove) throw new Error('remove failed');
    const index = this.copies.findIndex((c) => c.id === id);
    if (index >= 0) this.copies.splice(index, 1);
  }

  /** Копія заданого віку (для перевірки строку зберігання й періодичності). */
  seed(id: string, createdAt: Temporal.Instant): void {
    this.copies.push({ id, createdAt });
  }
}

/** Поштовий сервіс, що відхиляє або не відповідає; фіксує час спроби за годинником. */
export class FlakyMailer implements Mailer {
  readonly attempts: { to: string; subject: string; text: string; at: Temporal.Instant }[] = [];
  mode: 'ok' | 'reject' | 'hang' = 'ok';

  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    this.attempts.push({ to, subject, text, at: this.clock.now() });
    if (this.mode === 'reject') throw new Error('smtp unavailable');
    if (this.mode === 'hang') await new Promise<void>(() => {});
  }
}
