import { Temporal } from '@js-temporal/polyfill';
import type { Clock } from '../../src/shared/clock.ts';

/** Керований годинник для часових тестів (REQ-NF-003, строки кодів і сеансів). */
export class ManualClock implements Clock {
  private current: Temporal.Instant;

  constructor(start: string) {
    this.current = Temporal.Instant.from(start);
  }

  now(): Temporal.Instant {
    return this.current;
  }

  set(instant: string): void {
    this.current = Temporal.Instant.from(instant);
  }

  advance(duration: Temporal.DurationLike): void {
    this.current = this.current.add(duration);
  }
}
