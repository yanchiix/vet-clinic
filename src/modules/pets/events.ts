/**
 * @fileoverview Припинення опіки та смерть тварини з виправленнями.
 */

import type { FastifyRequest } from 'fastify';
import type { Kysely, Selectable } from 'kysely';
import { sql } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database, PetEventTable } from '../../shared/db.ts';
import { invalidRequest, notFound } from '../../shared/errors.ts';
import { requireStaff } from '../access/authorization.ts';
import { localDate, localInstant, parseDate, toLocalIso } from '../appointments/time.ts';
import { recordStatusChange } from '../appointments/status-history.ts';
import type { ModuleDeps } from '../deps.ts';
import { findPet } from './access.ts';

type Db = Kysely<Database>;
type Kind = PetEventTable['kind'];
type EventRow = Omit<Selectable<PetEventTable>, 'event_date'> & { event_date: string };

const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

const EVENT_COLUMNS = ['id', 'pet_id', 'kind', sql<string>`event_date::text`.as('event_date'), 'event_time', 'recorded_at', 'recorded_by', 'active'] as const;

const REASON = {
  death: 'Тварину позначено як померлу; прийом скасовано автоматично.',
  closure: 'Опіку над твариною припинено; прийом скасовано автоматично.',
} as const;
const PROPOSAL_REASON = 'Пропозицію відхилено автоматично: за твариною внесено подію смерті або припинення опіки.';

async function viewOf(db: Db, row: EventRow) {
  const history = await db.selectFrom('pet_event_correction').select(['reason', 'corrected_at', 'corrected_by']).where('event_id', '=', row.id).orderBy('corrected_at').orderBy('id').execute();
  return {
    id: row.id,
    eventDate: row.event_date,
    ...(row.event_time === null ? {} : { eventTime: row.event_time }),
    recordedAt: toLocalIso(toInstant(row.recorded_at)),
    recordedBy: row.recorded_by,
    correctionHistory: history.map((h) => ({ reason: h.reason, correctedAt: toLocalIso(toInstant(h.corrected_at)), correctedBy: h.corrected_by })),
  };
}

const flagOf = (kind: Kind) => (kind === 'death' ? 'deceased' : 'ownership_closed');

export function createPetEventHandlers(deps: ModuleDeps): Handlers {
  const { db } = deps;

  /** REQ-F-030: майбутні дата чи час (Europe/Kyiv) відхиляються; неіснуючий й неоднозначний місцевий час — без зсуву. */
  function checkEventMoment(body: { eventDate: string; eventTime?: string }, now: Temporal.Instant): void {
    const date = parseDate(body.eventDate);
    if (!date) throw invalidRequest([{ in: 'body', path: '/eventDate', rule: 'format' }]);
    if (body.eventTime === undefined) {
      if (Temporal.PlainDate.compare(date, localDate(now)) > 0) throw invalidRequest([{ in: 'body', path: '/eventDate', rule: 'future' }]);
      return;
    }
    const moment = localInstant(date, body.eventTime);
    if (!moment) throw invalidRequest([{ in: 'body', path: '/eventTime', rule: 'local_time' }]);
    if (Temporal.Instant.compare(moment, now) > 0) throw invalidRequest([{ in: 'body', path: '/eventTime', rule: 'future' }]);
  }

  async function record(kind: Kind, request: FastifyRequest) {
    const actor = requireStaff(request);
    const { petId } = request.params as { petId: string };
    const body = request.body as { eventDate: string; eventTime?: string };
    const now = deps.clock.now();
    checkEventMoment(body, now);
    return db.transaction().execute(async (trx) => {
      // Блокування картки впорядковує позначку щодо запису, пропозицій і повторних внесень.
      const pet = await findPet(trx, petId, true);
      const active = (await trx.selectFrom('pet_event').select(EVENT_COLUMNS).where('pet_id', '=', pet.id).where('kind', '=', kind).where('active', '=', true).executeTakeFirst()) as EventRow | undefined;
      // Повторне внесення діючої позначки не створює другої події й не змінює першу.
      if (active) return viewOf(trx, active);
      const created = (await trx
        .insertInto('pet_event')
        .values({ pet_id: pet.id, kind, event_date: body.eventDate, event_time: body.eventTime ?? null, recorded_at: now.toString(), recorded_by: actor.id })
        .returning(EVENT_COLUMNS)
        .executeTakeFirstOrThrow()) as EventRow;
      await trx.updateTable('pet').set({ [flagOf(kind)]: true }).where('id', '=', pet.id).execute();
      // REQ-F-031: нерозглянута пропозиція відхиляється з причиною; історія лишається.
      await trx
        .updateTable('pet_change_proposal')
        .set({ decision: 'rejected', rejection_reason: PROPOSAL_REASON, decided_at: now.toString() })
        .where('pet_id', '=', pet.id)
        .where('decision', 'is', null)
        .execute();
      // REQ-F-032: лише підтверджені прийоми, що ще не почалися, скасовуються з видимою клієнту причиною.
      const future = await trx
        .selectFrom('appointment')
        .select('id')
        .where('pet_id', '=', pet.id)
        .where('status', '=', 'Підтверджено')
        .where('starts_at', '>', toDate(now))
        .forUpdate()
        .execute();
      for (const { id } of future) {
        await trx.updateTable('appointment').set({ status: 'Скасований', cancellation_reason: REASON[kind] }).where('id', '=', id).execute();
        await recordStatusChange(trx, { appointmentId: id, previous: 'Підтверджено', next: 'Скасований', by: actor.id, at: now, reason: REASON[kind] });
      }
      return viewOf(trx, created);
    });
  }

  async function correct(kind: Kind, request: FastifyRequest) {
    const actor = requireStaff(request);
    const { petId } = request.params as { petId: string };
    const body = request.body as { corrected: boolean; reason: string };
    if (body.corrected !== true) throw invalidRequest([{ in: 'body', path: '/corrected', rule: 'must_be_true' }]);
    if (body.reason.trim().length === 0) throw invalidRequest([{ in: 'body', path: '/reason', rule: 'required' }]);
    const now = deps.clock.now();
    return db.transaction().execute(async (trx) => {
      const pet = await findPet(trx, petId, true);
      const active = (await trx.selectFrom('pet_event').select(EVENT_COLUMNS).where('pet_id', '=', pet.id).where('kind', '=', kind).where('active', '=', true).executeTakeFirst()) as EventRow | undefined;
      if (active) {
        await trx.updateTable('pet_event').set({ active: false }).where('id', '=', active.id).execute();
        await trx.insertInto('pet_event_correction').values({ event_id: active.id, reason: body.reason, corrected_at: now.toString(), corrected_by: actor.id }).execute();
        await trx.updateTable('pet').set({ [flagOf(kind)]: false }).where('id', '=', pet.id).execute();
        return viewOf(trx, active);
      }
      // Повторне виправлення вже знятої позначки нічого не змінює: повертається остання подія з історією.
      const last = (await trx.selectFrom('pet_event').select(EVENT_COLUMNS).where('pet_id', '=', pet.id).where('kind', '=', kind).orderBy('recorded_at', 'desc').orderBy('id', 'desc').executeTakeFirst()) as EventRow | undefined;
      if (!last) throw notFound();
      return viewOf(trx, last);
    });
  }

  return {
    // REQ-F-030–032: адміністратор чи ветеринар; смерть і припинення опіки — окремі незалежні позначки
    async recordPetDeath(request, reply) {
      return reply.status(201).send(await record('death', request));
    },
    async recordOwnershipClosure(request, reply) {
      return reply.status(201).send(await record('closure', request));
    },
    // REQ-F-033: з причиною й історією; інша позначка й скасовані прийоми не змінюються
    async correctPetDeath(request, reply) {
      return reply.status(200).send(await correct('death', request));
    },
    async correctOwnershipClosure(request, reply) {
      return reply.status(200).send(await correct('closure', request));
    },
  };
}
