import { Temporal } from '@js-temporal/polyfill';

/** Часовий пояс клініки (REQ-NF-003). */
export const CLINIC_TIME_ZONE = 'Europe/Kyiv';

/**
 * Єдине джерело поточного часу; у тестах підміняється керованим годинником.
 * @see {@link systemClock}
 */
export interface Clock {
  now(): Temporal.Instant;
}

/** Момент для порівнянь у БД і відповідей API (точність — мілісекунди). */
export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

export const systemClock: Clock = {
  now: () => Temporal.Now.instant(),
};
