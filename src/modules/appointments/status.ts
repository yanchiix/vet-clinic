import type { Actor, Handlers } from '../../app.ts';
import { isExclusionViolation, isUniqueViolation, type AppointmentStatus } from '../../shared/db.ts';
import { conflict, forbidden, invalidRequest } from '../../shared/errors.ts';
import { requireStaff } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { hasCorrectDescription } from '../medical/repository.ts';
import { COLUMNS, findAppointment, loadVeterinarian, toViews, type AppointmentRow } from './appointments.ts';
import { requireEventChronology } from './chronology.ts';
import { loadSchedule } from './schedules.ts';
import { recordStatusChange } from './status-history.ts';
import { SLOT_MS, localDate, slotStartsOf } from './time.ts';
import { Temporal } from '@js-temporal/polyfill';

type StatusBody = { status: AppointmentStatus; reason?: string };

const isAdministrator = (actor: Actor) => actor.type === 'staff' && actor.role === 'administrator';
const isAssignedVet = (actor: Actor, row: AppointmentRow) => actor.type === 'staff' && actor.role === 'veterinarian' && actor.id === row.veterinarian_id;

export function createStatusHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-046–050: проведення, неявка, скасування після початку й виправлення статусів
    async changeAppointmentStatus(request, reply) {
      const actor = requireStaff(request);
      const { appointmentId } = request.params as { appointmentId: string };
      const body = request.body as StatusBody;
      const reason = body.reason?.trim();
      if (body.status !== 'Проведений' && body.status !== 'Неявка' && (reason === undefined || reason.length === 0)) {
        throw invalidRequest([{ in: 'body', path: '/reason', rule: 'required' }]);
      }
      const now = deps.clock.now();
      try {
        const updated = await deps.db.transaction().execute(async (trx) => {
          // Порядок блокувань той самий, що й у фіксації події: спершу картка, потім прийом.
          const peek = await findAppointment(trx, appointmentId);
          await trx.selectFrom('pet').select('id').where('id', '=', peek.pet_id).forShare().executeTakeFirst();
          const row = await findAppointment(trx, appointmentId, true);
          const started = row.starts_at.getTime() <= now.epochMilliseconds;
          let cancellationReason: string | null = null;

          if (body.status === 'Проведений') {
            // Лише призначений лікар, після початку й за наявності коректного опису; опис сам статус не змінює.
            if (!isAssignedVet(actor, row)) throw forbidden();
            if (row.status !== 'Підтверджено' || !started || !(await hasCorrectDescription(trx, row.id))) throw conflict();
          } else if (body.status === 'Неявка') {
            if (!isAdministrator(actor)) throw forbidden();
            if (row.status !== 'Підтверджено' || !started) throw conflict();
          } else if (body.status === 'Скасований') {
            // Скасування клієнтом чи до початку — окрема операція; тут — лише адміністратор після початку.
            if (!isAdministrator(actor)) throw forbidden();
            if (row.status !== 'Підтверджено' || !started) throw conflict();
            cancellationReason = reason as string;
          } else {
            // Виправлення до «Підтверджено»: «Скасований»/«Неявка» — адміністратор, «Проведений» — призначений лікар.
            if (row.status === 'Підтверджено') throw conflict();
            if (row.status === 'Проведений' ? !isAssignedVet(actor, row) : !isAdministrator(actor)) throw forbidden();
            await requireRestorable(trx, row, started);
          }

          const result = await trx
            .updateTable('appointment')
            .set({ status: body.status, cancellation_reason: cancellationReason })
            .where('id', '=', row.id)
            .returning(COLUMNS)
            .executeTakeFirstOrThrow();
          await recordStatusChange(trx, { appointmentId: row.id, previous: row.status, next: body.status, by: actor.id, at: now, reason });
          return result;
        });
        return reply.status(200).send((await toViews(deps.db, [updated]))[0]);
      } catch (error) {
        // Інтервал уже зайнятий лікарем чи твариною або інший активний прийом за рекомендацією: прийом не змінюється.
        if (isExclusionViolation(error) || isUniqueViolation(error)) throw conflict();
        throw error;
      }
    },
  };

  /** REQ-F-050: перевірки відновлення; жоден інший прийом при цьому не скасовується. */
  async function requireRestorable(trx: Parameters<typeof loadVeterinarian>[0], row: AppointmentRow, started: boolean): Promise<void> {
    const pet = await trx.selectFrom('pet').select(['current_owner_id', 'deceased', 'ownership_closed']).where('id', '=', row.pet_id).executeTakeFirstOrThrow();
    const start = Temporal.Instant.fromEpochMilliseconds(row.starts_at.getTime());
    if (started) {
      // Минулий запис: правила REQ-F-052/053 — без чинного розкладу й блокування лікаря; хронологія щодо подій.
      await requireEventChronology(trx, row.pet_id, start, start.add({ milliseconds: SLOT_MS }), false);
      return;
    }
    if (pet.deceased || pet.ownership_closed || pet.current_owner_id !== row.client_id) throw conflict();
    const vet = await loadVeterinarian(trx, row.veterinarian_id);
    if (!vet || vet.blocked) throw conflict();
    const intervals = await loadSchedule(trx, row.veterinarian_id, localDate(start), 'share');
    if (!intervals || !slotStartsOf(intervals).some((slot) => slot.epochMilliseconds === start.epochMilliseconds)) throw conflict();
  }
}
