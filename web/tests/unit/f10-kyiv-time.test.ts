import { describe, expect, it } from 'vitest';
import { formatKyivDate, formatKyivDateTime, formatKyivTime, kyivLocalToInstant } from '../../src/lib/time.ts';

describe('F10 REQ-NF-003 AC-NF-003: показ часу за Europe/Kyiv', () => {
  it('літо (UTC+3): 09:00Z → 12:00', () => {
    expect(formatKyivTime('2027-06-01T09:00:00Z')).toBe('12:00');
    expect(formatKyivDateTime('2027-06-01T09:00:00Z')).toBe('01.06.2027, 12:00');
  });

  it('зима (UTC+2): 09:00Z → 11:00', () => {
    expect(formatKyivTime('2026-12-21T09:00:00Z')).toBe('11:00');
    expect(formatKyivDate('2026-12-21T09:00:00Z')).toBe('21.12.2026');
  });

  it('дата береться за Києвом, а не за UTC: 22:30Z зимою — уже наступний день', () => {
    expect(formatKyivDate('2026-12-21T22:30:00Z')).toBe('22.12.2026');
    expect(formatKyivDateTime('2026-12-21T22:30:00Z')).toBe('22.12.2026, 00:30');
  });

  it('не залежить від часового поясу процесу', () => {
    const before = process.env['TZ'];
    try {
      process.env['TZ'] = 'America/Los_Angeles';
      expect(formatKyivTime('2027-06-01T09:00:00Z')).toBe('12:00');
    } finally {
      if (before === undefined) delete process.env['TZ'];
      else process.env['TZ'] = before;
    }
  });
});

describe('F10 REQ-NF-003 AC-NF-003: місцевий час Києва → момент UTC', () => {
  it('звичайний час: зима і літо', () => {
    expect(kyivLocalToInstant('2026-12-21', '10:00')).toEqual({ ok: true, instant: '2026-12-21T08:00:00Z' });
    expect(kyivLocalToInstant('2027-06-01', '12:00')).toEqual({ ok: true, instant: '2027-06-01T09:00:00Z' });
  });

  it('неіснуючий час переходу на літній (2027-03-28 03:30) відхиляється без зсуву', () => {
    expect(kyivLocalToInstant('2027-03-28', '03:30')).toEqual({ ok: false, reason: 'nonexistent' });
  });

  it('неоднозначний час переходу на зимовий (2027-10-31 03:30) відхиляється без зсуву', () => {
    expect(kyivLocalToInstant('2027-10-31', '03:30')).toEqual({ ok: false, reason: 'ambiguous' });
  });

  it('межі переходу: 02:59 і 04:00 у день переходу на літній час коректні', () => {
    expect(kyivLocalToInstant('2027-03-28', '02:59')).toEqual({ ok: true, instant: '2027-03-28T00:59:00Z' });
    expect(kyivLocalToInstant('2027-03-28', '04:00')).toEqual({ ok: true, instant: '2027-03-28T01:00:00Z' });
  });

  it.each([['2026-02-30', '10:00'], ['2026-12-21', '25:00'], ['2026-12-21', ''], ['', '10:00'], ['21.12.2026', '10:00']])('некоректне значення %s %s', (date, time) => {
    expect(kyivLocalToInstant(date, time)).toEqual({ ok: false, reason: 'invalid' });
  });
});
