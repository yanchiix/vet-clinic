export type PasswordCheck = { ok: true } | { ok: false; reason: 'too_short' | 'too_long' };
export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;
/** REQ-NF-010: 15–128 кодових точок Unicode; пароль не обрізається й не змінюється. */
export function validatePassword(value: string): PasswordCheck {
  const length = Array.from(value).length;
  if (length < PASSWORD_MIN) return { ok: false, reason: 'too_short' };
  if (length > PASSWORD_MAX) return { ok: false, reason: 'too_long' };
  return { ok: true };
}
