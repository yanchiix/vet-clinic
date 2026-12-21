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
 * Пошта не налаштована (DEP-002): надсилання завершується помилкою, тож невдача листа про помилку копіювання
 * фіксується в журналі (`notification: failed`), а не вдає доставку. Реальний адаптер підключається після DEP-002.
 */
export const unavailableMailer: Mailer = {
  send: async () => {
    throw new Error('Поштовий сервіс не налаштовано');
  },
};

/**
 * Шлюз без налаштованого SMS-сервісу (до DEP-002): кожне надсилання відхиляється,
 * тож дії з кодом завершуються станом «не підтверджено» (REQ-F-073). Код ніде не виводиться.
 */
export const unavailableSmsGateway: SmsGateway = {
  send: async () => ({ status: 'rejected' }),
};

/**
 * Сховище файлів вкладень (F05). Ключ — ідентифікатор, який видає сервер (UUID); ім’я файла
 * від користувача до сховища не потрапляє.
 */
export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | undefined>;
  remove(key: string): Promise<void>;
}

/** Сховище не налаштоване: збереження вкладень завершується помилкою, а не тихою втратою файла. */
export const unavailableFileStorage: FileStorage = {
  put: async () => {
    throw new Error('Сховище файлів не налаштовано');
  },
  get: async () => undefined,
  remove: async () => {},
};
