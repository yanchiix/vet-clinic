import type { Mailer, SmsGateway, SmsSendResult } from '../../src/integrations/ports.ts';

/**
 * Імітація SMS-сервісу. 'hang' — сервіс не відповідає (перевірка граничного очікування REQ-NF-006).
 * Імітація не є доказом доставки на телефон (V01).
 */
export class FakeSmsGateway implements SmsGateway {
  readonly sent: { phone: string; text: string }[] = [];
  nextResult: SmsSendResult | 'hang' = { status: 'accepted' };

  async send(phone: string, text: string): Promise<SmsSendResult> {
    this.sent.push({ phone, text });
    const result = this.nextResult;
    if (result === 'hang') return new Promise<SmsSendResult>(() => {});
    return result;
  }

  /** Шестизначний код з останнього повідомлення на номер. */
  lastCode(phone: string): string {
    const message = this.sent.filter((m) => m.phone === phone).at(-1);
    const code = message && /(?<!\d)(\d{6})(?!\d)/.exec(message.text)?.[1];
    if (!code) throw new Error(`Немає SMS-коду для ${phone}`);
    return code;
  }

  countTo(phone: string): number {
    return this.sent.filter((m) => m.phone === phone).length;
  }

  reset(): void {
    this.sent.length = 0;
    this.nextResult = { status: 'accepted' };
  }
}

/**
 * Детерміновані SMS-коди для тестів: кожен виданий код відрізняється від усіх попередніх
 * у межах застосунку, тож перевірки заміненого коду не залежать від випадкового збігу.
 * Коди парні від 200000: `код + 1` (неправильний код у тестах) ніколи не видається,
 * фіксовані значення тестів на кшталт 123456 також, а самі коди не є підрядками тестових номерів.
 */
export class SequentialSmsCodes {
  private issued = 0;

  readonly next = (): string => {
    const code = 200_000 + 2 * this.issued;
    if (code > 999_998) throw new Error('Вичерпано тестові SMS-коди');
    this.issued += 1;
    return String(code);
  };
}

export class FakeMailer implements Mailer {
  readonly sent: { to: string; subject: string; text: string }[] = [];

  async send(to: string, subject: string, text: string): Promise<void> {
    this.sent.push({ to, subject, text });
  }
}
