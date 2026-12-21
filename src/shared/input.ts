import { invalidRequest } from './errors.ts';
import { isAcceptablePassword } from './passwords.ts';
import { normalizePhone } from './phone.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ідентифікатор, якого не може бути в БД (не UUID), означає відсутній ресурс. */
export const isUuid = (value: string) => UUID.test(value);

/** Номер із тіла запиту, нормалізований за REQ-F-002, або `400`. */
export function requirePhone(value: string, path: string): string {
  const phone = normalizePhone(value);
  if (!phone) throw invalidRequest([{ in: 'body', path, rule: 'format' }]);
  return phone;
}

/** Пароль за REQ-NF-010 або `400`; перевіряється до коду чи посилання, тож не витрачає спроби. */
export function requirePassword(value: string, path: string): void {
  if (!isAcceptablePassword(value)) throw invalidRequest([{ in: 'body', path, rule: 'length' }]);
}
