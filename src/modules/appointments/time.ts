/**
 * @fileoverview Розклад і час клініки: Europe/Kyiv, інтервали `[початок, кінець)`, слоти по 20 хвилин.
 */

import { Temporal } from '@js-temporal/polyfill';
import { CLINIC_TIME_ZONE } from '../../shared/clock.ts';
import type { WorkInterval } from '../../shared/db.ts';

/** Тривалість прийому (REQ-F-037). */
export const SLOT_MINUTES = 20;
export const SLOT_MS = SLOT_MINUTES * 60_000;

export interface ResolvedInterval extends WorkInterval {
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
}

/** Календарна дата `YYYY-MM-DD`; недійсна (наприклад, 30 лютого) — `undefined`. */
export function parseDate(value: string): Temporal.PlainDate | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return undefined;
  }
}

/** Момент для будь-якого запису з зсувом; не момент — `undefined`. */
export function parseInstant(value: string): Temporal.Instant | undefined {
  try {
    return Temporal.Instant.from(value);
  } catch {
    return undefined;
  }
}

/**
 * Місцевий час клініки як момент (REQ-NF-003).
 * @param date - календарна дата.
 * @param hm - час `HH:MM`.
 * @returns момент або `undefined` для неіснуючого чи неоднозначного часу (без зсуву).
 */
export function localInstant(date: Temporal.PlainDate, hm: string): Temporal.Instant | undefined {
  try {
    return Temporal.PlainDateTime.from(`${date.toString()}T${hm}`).toZonedDateTime(CLINIC_TIME_ZONE, { disambiguation: 'reject' }).toInstant();
  } catch {
    return undefined;
  }
}

/** Місцева дата клініки для моменту. */
export const localDate = (instant: Temporal.Instant): Temporal.PlainDate => instant.toZonedDateTimeISO(CLINIC_TIME_ZONE).toPlainDate();

/** Межі місцевої доби `[початок, кінець)`. */
export function dayBounds(date: Temporal.PlainDate): { from: Temporal.Instant; to: Temporal.Instant } {
  return {
    from: date.toZonedDateTime(CLINIC_TIME_ZONE).toInstant(),
    to: date.add({ days: 1 }).toZonedDateTime(CLINIC_TIME_ZONE).toInstant(),
  };
}

/** Момент із місцевим зсувом Europe/Kyiv (`+02:00`/`+03:00`) для відповідей API. */
export const toLocalIso = (instant: Temporal.Instant): string => instant.toZonedDateTimeISO(CLINIC_TIME_ZONE).toString({ timeZoneName: 'never', smallestUnit: 'second' });

/**
 * Перевіряє й розв’язує робочі інтервали дня.
 * @remarks Інтервали непорожні, початок раніше кінця, без перетину (суміжні дозволені),
 * межі в існуючому й однозначному місцевому часі.
 * @param date - дата розкладу.
 * @param list - інтервали місцевого часу.
 * @returns відсортовані інтервали з моментами або `undefined`, якщо порушено будь-яку умову.
 */
export function resolveIntervals(date: Temporal.PlainDate, list: readonly WorkInterval[]): ResolvedInterval[] | undefined {
  if (list.length === 0) return undefined;
  const sorted = [...list].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const resolved: ResolvedInterval[] = [];
  for (const { start, end } of sorted) {
    if (!(start < end)) return undefined;
    const startsAt = localInstant(date, start);
    const endsAt = localInstant(date, end);
    if (!startsAt || !endsAt) return undefined;
    const previous = resolved.at(-1);
    if (previous && start < previous.end) return undefined;
    resolved.push({ start, end, startsAt, endsAt });
  }
  return resolved;
}

/** Місцевий час моменту однозначний (не потрапляє в 03:00–03:59 осіннього переходу). */
function hasUnambiguousLocalTime(instant: Temporal.Instant): boolean {
  try {
    instant.toZonedDateTimeISO(CLINIC_TIME_ZONE).toPlainDateTime().toZonedDateTime(CLINIC_TIME_ZONE, { disambiguation: 'reject' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Початки слотів: кожні 20 хвилин фактичного часу від початку інтервалу, слот повністю в межах інтервалу.
 * @remarks Слоти з неоднозначним місцевим часом (осінній перехід) пропускаються.
 */
export function slotStartsOf(intervals: readonly ResolvedInterval[]): Temporal.Instant[] {
  const starts: Temporal.Instant[] = [];
  for (const { startsAt, endsAt } of intervals) {
    for (let ms = startsAt.epochMilliseconds; ms + SLOT_MS <= endsAt.epochMilliseconds; ms += SLOT_MS) {
      const instant = Temporal.Instant.fromEpochMilliseconds(ms);
      if (hasUnambiguousLocalTime(instant)) starts.push(instant);
    }
  }
  return starts;
}

/** Прийом `[start, start + 20 хв)` повністю вміщується в один із інтервалів. */
export function fitsIntervals(intervals: readonly ResolvedInterval[], startMs: number): boolean {
  return intervals.some((i) => i.startsAt.epochMilliseconds <= startMs && startMs + SLOT_MS <= i.endsAt.epochMilliseconds);
}
