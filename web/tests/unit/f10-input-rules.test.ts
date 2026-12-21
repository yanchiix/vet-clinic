import { describe, expect, it } from 'vitest';
import { normalizePhone } from '../../src/lib/phone.ts';
import { validatePassword } from '../../src/lib/password.ts';

describe('F10 REQ-F-002 AC-F-002: формат телефону в інтерфейсі', () => {
  it.each([
    ['+380501234567', '+380501234567'],
    ['+38 (050) 123-45-67', '+380501234567'],
    ['+380 50 123 45 67', '+380501234567'],
  ])('приймає %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['0501234567', '+38050123456', '+3805012345678', '+380a01234567', '+1 202 555 0100', '', '   '])('відхиляє %j без доповнення коду країни', (input) => {
    expect(normalizePhone(input)).toBeUndefined();
  });
});

describe('F10 REQ-NF-010 AC-NF-010: правила пароля в кодових точках Unicode', () => {
  const points = (n: number, ch = 'а') => ch.repeat(n);

  it('приймає 15 і 128 кодових точок', () => {
    expect(validatePassword(points(15))).toEqual({ ok: true });
    expect(validatePassword(points(128))).toEqual({ ok: true });
  });

  it('відхиляє 14 і 129 кодових точок із різними причинами', () => {
    expect(validatePassword(points(14))).toEqual({ ok: false, reason: 'too_short' });
    expect(validatePassword(points(129))).toEqual({ ok: false, reason: 'too_long' });
  });

  it('рахує кодові точки, а не UTF-16 одиниці: 15 символів поза BMP — допустимі', () => {
    expect(validatePassword('😀'.repeat(15))).toEqual({ ok: true });
    expect(validatePassword('😀'.repeat(14))).toEqual({ ok: false, reason: 'too_short' });
    expect(validatePassword('😀'.repeat(128))).toEqual({ ok: true });
    expect(validatePassword('😀'.repeat(129))).toEqual({ ok: false, reason: 'too_long' });
  });

  it('пробіли зараховуються і не обрізаються', () => {
    expect(validatePassword(' '.repeat(15))).toEqual({ ok: true });
    expect(validatePassword(`${' '.repeat(7)}абвгдеж${' '.repeat(7)}`.trim())).toEqual({ ok: false, reason: 'too_short' });
    expect(validatePassword(`  ${points(13)}  `)).toEqual({ ok: true });
  });
});
