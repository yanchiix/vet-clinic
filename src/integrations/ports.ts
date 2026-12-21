/**
 * Межі зовнішніх сервісів. Реальні адаптери підключаються після DEP-002/DEP-003;
 * до того тести використовують заглушки з `tests/support/fakes.ts`.
 */
export type SmsSendResult = { status: 'accepted' } | { status: 'rejected' } | { status: 'timeout' };

export interface SmsGateway {
  /** Очікування відповіді обмежене 10 секундами (REQ-NF-006). */
  send(phone: string, text: string): Promise<SmsSendResult>;
}

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

/**
 * Шлюз без налаштованого SMS-сервісу (до DEP-002): кожне надсилання відхиляється,
 * тож дії з кодом завершуються станом «не підтверджено» (REQ-F-073). Код ніде не виводиться.
 */
export const unavailableSmsGateway: SmsGateway = {
  send: async () => ({ status: 'rejected' }),
};
