/**
 * @fileoverview Показ і введення часу в Europe/Kyiv (REQ-NF-003).
 */

import { Temporal } from '@js-temporal/polyfill';

export type LocalToInstant = { ok: true; instant: string } | { ok: false; reason: 'nonexistent' | 'ambiguous' | 'invalid' };
const ZONE = 'Europe/Kyiv';

function kyiv(iso: string): Temporal.ZonedDateTime {
  return Temporal.Instant.from(iso).toZonedDateTimeISO(ZONE);
}
const p2 = (n: number) => String(n).padStart(2, '0');

/** REQ-NF-003: показ у Europe/Kyiv незалежно від пристрою. */
export function formatKyivTime(iso: string): string {
  const z = kyiv(iso);
  return `${p2(z.hour)}:${p2(z.minute)}`;
}
export function formatKyivDate(iso: string): string {
  const z = kyiv(iso);
  return `${p2(z.day)}.${p2(z.month)}.${z.year}`;
}
export function formatKyivDateTime(iso: string): string {
  return `${formatKyivDate(iso)}, ${formatKyivTime(iso)}`;
}
const WEEKDAYS = ['понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота', 'неділя'];
export function formatKyivWeekday(iso: string): string {
  return WEEKDAYS[kyiv(iso).dayOfWeek - 1] ?? '';
}
/** Дата YYYY-MM-DD за Києвом для моменту. */
export function kyivDateOf(iso: string): string {
  return kyiv(iso).toPlainDate().toString();
}

/**
 * Місцевий час Києва → момент UTC; неіснуючий і неоднозначний час відхиляється без зсуву.
 * @param date - `YYYY-MM-DD`.
 * @param time - `HH:MM`.
 * @returns `{ ok: true, instant }` або причину відмови.
 */
export function kyivLocalToInstant(date: string, time: string): LocalToInstant {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, reason: 'invalid' };
  let plain: Temporal.PlainDateTime;
  try {
    plain = Temporal.PlainDateTime.from(`${date}T${time}`, { overflow: 'reject' });
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const options = (disambiguation: 'earlier' | 'later') => plain.toZonedDateTime(ZONE, { disambiguation });
  const earlier = options('earlier');
  const later = options('later');
  if (earlier.epochMilliseconds !== later.epochMilliseconds) {
    // Дві різні відповіді: час існує двічі (ambiguous) або не існує (відповіді не збігаються з введеним).
    const exact = earlier.toPlainDateTime().equals(plain) && later.toPlainDateTime().equals(plain);
    return { ok: false, reason: exact ? 'ambiguous' : 'nonexistent' };
  }
  if (!earlier.toPlainDateTime().equals(plain)) return { ok: false, reason: 'nonexistent' };
  return { ok: true, instant: earlier.toInstant().toString() };
}

/** Межі доби за Києвом як моменти UTC: [початок, початок наступної доби). */
export function kyivDayBounds(date: string): { from: string; to: string } {
  const start = Temporal.PlainDate.from(date).toZonedDateTime(ZONE);
  return { from: start.toInstant().toString(), to: start.add({ days: 1 }).toInstant().toString() };
}
export function todayInKyiv(): string {
  return Temporal.Now.zonedDateTimeISO(ZONE).toPlainDate().toString();
}
