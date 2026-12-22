/**
 * @fileoverview Робочі інтервали ветеринарів і вільні слоти.
 */

import type { Kysely } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database, WorkInterval } from '../../shared/db.ts';
import { ScheduleConflictError, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { requireAdministrator, requireStaff } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { SLOT_MS, dayBounds, fitsIntervals, parseDate, resolveIntervals, slotStartsOf, toLocalIso, type ResolvedInterval } from './time.ts';

type Db = Kysely<Database>;

const badDate = () => invalidRequest([{ in: 'path', path: '/date', rule: 'format' }]);

/** Робочі інтервали лікаря на дату (розв’язані в моменти) або `undefined`, якщо розклад не задано. */
export async function loadSchedule(db: Db, staffId: string, date: Temporal.PlainDate, lock?: 'share' | 'update'): Promise<ResolvedInterval[] | undefined> {
  let query = db.selectFrom('staff_schedule').select('intervals').where('staff_id', '=', staffId).where('date', '=', date.toString());
  if (lock === 'share') query = query.forShare();
  if (lock === 'update') query = query.forUpdate();
  const row = await query.executeTakeFirst();
  return row ? resolveIntervals(date, row.intervals) : undefined;
}

/** Підтверджені прийоми лікаря на місцеву дату, що ще не почалися: вони блокують зміну й видалення розкладу. */
async function futureConfirmed(db: Db, staffId: string, date: Temporal.PlainDate, now: Temporal.Instant) {
  const { from, to } = dayBounds(date);
  return db
    .selectFrom('appointment')
    .select(['id', 'starts_at'])
    .where('veterinarian_id', '=', staffId)
    .where('status', '=', 'Підтверджено')
    .where('starts_at', '>', toDate(now))
    .where('starts_at', '>=', toDate(from))
    .where('starts_at', '<', toDate(to))
    .orderBy('starts_at')
    .orderBy('id')
    .execute();
}

export function createScheduleHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-036, REQ-F-081: адміністратор — будь-який розклад, ветеринар — лише власний
    async getStaffScheduleForDate(request, reply) {
      const actor = requireStaff(request);
      const { staffId, date } = request.params as { staffId: string; date: string };
      const day = parseDate(date);
      if (!day) throw badDate();
      if (actor.role === 'veterinarian' && actor.id !== staffId) throw forbidden();
      if (!isUuid(staffId)) throw notFound();
      const row = await deps.db.selectFrom('staff_schedule').select('intervals').where('staff_id', '=', staffId).where('date', '=', day.toString()).executeTakeFirst();
      if (!row) throw notFound();
      return reply.status(200).send({ intervals: row.intervals });
    },

    // REQ-F-036, REQ-F-038: лише адміністратор; зміна не зсуває й не обходить підтверджені прийоми
    async setStaffScheduleForDate(request, reply) {
      requireAdministrator(request);
      const { staffId, date } = request.params as { staffId: string; date: string };
      const day = parseDate(date);
      if (!day) throw badDate();
      if (!isUuid(staffId)) throw notFound();
      const { intervals } = request.body as { intervals: WorkInterval[] };
      const now = deps.clock.now();
      const stored = await deps.db.transaction().execute(async (trx) => {
        // Блокування рядка лікаря впорядковує зміну розкладу й одночасні записи на прийом.
        const staff = await trx.selectFrom('staff_account').select(['id', 'role']).where('id', '=', staffId).forNoKeyUpdate().executeTakeFirst();
        if (!staff) throw notFound();
        if (staff.role !== 'veterinarian') throw invalidRequest([{ in: 'path', path: '/staffId', rule: 'not_veterinarian' }]);
        const resolved = resolveIntervals(day, intervals);
        if (!resolved) throw invalidRequest([{ in: 'body', path: '/intervals', rule: 'invalid_intervals' }]);
        const blocking = (await futureConfirmed(trx, staffId, day, now)).filter((a) => !fitsIntervals(resolved, a.starts_at.getTime()));
        if (blocking.length > 0) throw new ScheduleConflictError(blocking.map((a) => a.id));
        const normalized = resolved.map(({ start, end }) => ({ start, end }));
        await trx
          .insertInto('staff_schedule')
          .values({ staff_id: staffId, date: day.toString(), intervals: JSON.stringify(normalized) })
          .onConflict((conflict) => conflict.columns(['staff_id', 'date']).doUpdateSet({ intervals: JSON.stringify(normalized) }))
          .execute();
        return normalized;
      });
      return reply.status(200).send({ intervals: stored });
    },

    // REQ-F-081, REQ-F-038: історичні прийоми видалення не блокують
    async deleteStaffScheduleForDate(request, reply) {
      requireAdministrator(request);
      const { staffId, date } = request.params as { staffId: string; date: string };
      const day = parseDate(date);
      if (!day) throw badDate();
      if (!isUuid(staffId)) throw notFound();
      const now = deps.clock.now();
      await deps.db.transaction().execute(async (trx) => {
        const staff = await trx.selectFrom('staff_account').select('id').where('id', '=', staffId).forNoKeyUpdate().executeTakeFirst();
        if (!staff || !(await loadSchedule(trx, staffId, day, 'update'))) throw notFound();
        const blocking = await futureConfirmed(trx, staffId, day, now);
        if (blocking.length > 0) throw new ScheduleConflictError(blocking.map((a) => a.id));
        await trx.deleteFrom('staff_schedule').where('staff_id', '=', staffId).where('date', '=', day.toString()).execute();
      });
      return reply.status(204).send();
    },

    // REQ-F-037, REQ-F-039, REQ-NF-003: слоти по 20 хвилин без зайнятого, минулого й заблокованих лікарів
    async listAppointmentSlots(request, reply) {
      const query = request.query as { date: string; veterinarianId?: string };
      const day = parseDate(query.date);
      if (!day) throw invalidRequest([{ in: 'query', path: '/date', rule: 'format' }]);
      if (query.veterinarianId !== undefined && !isUuid(query.veterinarianId)) return reply.status(200).send({ items: [] });
      const now = deps.clock.now();
      let schedules = deps.db
        .selectFrom('staff_schedule')
        .innerJoin('staff_account', 'staff_account.id', 'staff_schedule.staff_id')
        .select(['staff_schedule.staff_id', 'staff_schedule.intervals'])
        .where('staff_schedule.date', '=', day.toString())
        .where('staff_account.role', '=', 'veterinarian')
        .where('staff_account.blocked', '=', false);
      if (query.veterinarianId !== undefined) schedules = schedules.where('staff_schedule.staff_id', '=', query.veterinarianId);
      const rows = await schedules.execute();
      if (rows.length === 0) return reply.status(200).send({ items: [] });

      const { from, to } = dayBounds(day);
      const busy = await deps.db
        .selectFrom('appointment')
        .select(['veterinarian_id', 'starts_at'])
        .where('veterinarian_id', 'in', rows.map((r) => r.staff_id))
        .where('status', '<>', 'Скасований')
        // Прийом, що почався до початку доби, може перетинатися зі слотами її початку.
        .where('starts_at', '>', new Date(from.epochMilliseconds - SLOT_MS))
        .where('starts_at', '<', toDate(to))
        .execute();

      const items: { veterinarianId: string; startsAt: string; endsAt: string; ms: number }[] = [];
      for (const row of rows) {
        const resolved = resolveIntervals(day, row.intervals);
        if (!resolved) continue;
        const occupied = busy.filter((b) => b.veterinarian_id === row.staff_id).map((b) => b.starts_at.getTime());
        for (const start of slotStartsOf(resolved)) {
          const ms = start.epochMilliseconds;
          if (Temporal.Instant.compare(start, now) <= 0) continue;
          if (occupied.some((o) => Math.abs(o - ms) < SLOT_MS)) continue;
          items.push({ veterinarianId: row.staff_id, startsAt: toLocalIso(start), endsAt: toLocalIso(start.add({ milliseconds: SLOT_MS })), ms });
        }
      }
      items.sort((a, b) => a.ms - b.ms || (a.veterinarianId < b.veterinarianId ? -1 : 1));
      return reply.status(200).send({ items: items.map(({ ms: _ms, ...slot }) => slot) });
    },
  };
}
