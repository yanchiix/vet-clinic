import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { Database } from '../../shared/db.ts';
import { conflict } from '../../shared/errors.ts';
import { localDate, localInstant, parseDate } from './time.ts';

/**
 * Хронологія прийому щодо діючих позначок тварини (REQ-F-052).
 * Смерть: прийом має початися раніше за час події (прийом, під час якого сталася смерть, допустимий).
 * Припинення опіки: прийом має завершитися не пізніше за час події.
 * Час події невідомий: прийом раніше за дату події допустимий; того самого дня — лише з явним підтвердженням; пізніше — ні.
 */
export async function requireEventChronology(db: Kysely<Database>, petId: string, start: Temporal.Instant, end: Temporal.Instant, sameDayConfirmed: boolean): Promise<void> {
  const events = await db
    .selectFrom('pet_event')
    .select(['kind', sql<string>`event_date::text`.as('event_date'), 'event_time'])
    .where('pet_id', '=', petId)
    .where('active', '=', true)
    .execute();
  for (const event of events) {
    const date = parseDate(event.event_date);
    if (!date) throw conflict();
    if (event.event_time === null) {
      const order = Temporal.PlainDate.compare(localDate(start), date);
      if (order > 0 || (order === 0 && !sameDayConfirmed)) throw conflict();
      continue;
    }
    const moment = localInstant(date, event.event_time);
    if (!moment) throw conflict();
    const ok = event.kind === 'death' ? Temporal.Instant.compare(start, moment) < 0 : Temporal.Instant.compare(end, moment) <= 0;
    if (!ok) throw conflict();
  }
}
