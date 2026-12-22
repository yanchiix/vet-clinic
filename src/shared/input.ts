/**
 * @fileoverview Перевірка значень із тіла запиту, спільна для модулів.
 */

import { invalidRequest } from './errors.ts';
import { isAcceptablePassword } from './passwords.ts';
import { normalizePhone } from './phone.ts';

export { isUuid } from './uuid.ts';

/**
 * Номер із тіла запиту, нормалізований за REQ-F-002.
 * @param value - номер, як його ввели.
 * @param path - JSON-шлях поля для `details.issues`.
 * @returns номер у форматі `+380XXXXXXXXX`.
 * @throws {@link ApiError} `400`, якщо формат недопустимий.
 */
export function requirePhone(value: string, path: string): string {
  const phone = normalizePhone(value);
  if (!phone) throw invalidRequest([{ in: 'body', path, rule: 'format' }]);
  return phone;
}

/**
 * Пароль за REQ-NF-010; перевіряється до коду чи посилання, тож не витрачає спроби.
 * @param value - пароль без нормалізації.
 * @param path - JSON-шлях поля для `details.issues`.
 * @throws {@link ApiError} `400`, якщо довжина поза межами.
 */
export function requirePassword(value: string, path: string): void {
  if (!isAcceptablePassword(value)) throw invalidRequest([{ in: 'body', path, rule: 'length' }]);
}
