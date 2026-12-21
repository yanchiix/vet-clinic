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
