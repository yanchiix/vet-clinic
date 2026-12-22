/**
 * @fileoverview Пошук тварин без підвищення прав доступу.
 */

import { sql } from 'kysely';
import type { Handlers } from '../../app.ts';
import { deletionBlocked, invalidRequest } from '../../shared/errors.ts';
import { isAdministrator, requireAdministrator, requireStaff } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { findPet } from './access.ts';

const NO_OWNER_LABEL = 'Поточний власник відсутній';

/** Пошук підрядка без урахування регістру; спецсимволи шаблонів не інтерпретуються. */
const containsText = (column: string, part: string) => sql<boolean>`strpos(lower(${sql.ref(column)}), lower(${part}::text)) > 0`;

export function createPetSearchHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-034: повний нормалізований телефон або частина імені чи прізвища
    async searchClients(request, reply) {
      requireStaff(request);
      const { phone, namePart } = request.query as { phone?: string; namePart?: string };
      if (!phone && !namePart) throw invalidRequest([{ in: 'query', path: '/phone', rule: 'criteria_required' }]);
      let query = deps.db.selectFrom('client_profile').select(['id', 'first_name', 'last_name', 'phone', 'merged_into']);
      if (phone) query = query.where('phone', '=', phone);
      // Архівний профіль бачить лише адміністратор і лише за повним номером (REQ-F-089).
      if (!(isAdministrator(request.actor) && phone && !namePart)) query = query.where('merged_into', 'is', null);
      if (namePart) {
        query = query.where((eb) => eb.or([containsText('first_name', namePart), containsText('last_name', namePart)]));
      }
      const rows = await query.orderBy('last_name').orderBy('first_name').orderBy('phone').execute();
      return reply.status(200).send({
        items: rows.map((r) => ({ id: r.id, firstName: r.first_name, lastName: r.last_name, phone: r.phone, ...(r.merged_into ? { mergedInto: r.merged_into } : {}) })),
      });
    },

    // REQ-F-035: частина клички або точний мікрочип; лише передбачені пошукові поля
    async searchPets(request, reply) {
      requireStaff(request);
      const { namePart, microchip } = request.query as { namePart?: string; microchip?: string };
      if (!namePart && !microchip) throw invalidRequest([{ in: 'query', path: '/namePart', rule: 'criteria_required' }]);
      let query = deps.db
        .selectFrom('pet')
        .leftJoin('client_profile', 'client_profile.id', 'pet.current_owner_id')
        .select(['pet.id', 'pet.name', 'pet.species', 'pet.deceased', 'pet.ownership_closed', 'client_profile.first_name', 'client_profile.last_name']);
      if (microchip) query = query.where('pet.microchip', '=', microchip);
      if (namePart) query = query.where(containsText('pet.name', namePart));
      const rows = await query.orderBy('pet.name').orderBy('pet.id').execute();
      return reply.status(200).send({
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          species: r.species,
          currentOwnerLabel: r.first_name === null ? NO_OWNER_LABEL : `${r.first_name} ${r.last_name}`,
          deceased: r.deceased,
          ownershipClosed: r.ownership_closed,
        })),
      });
    },

    // REQ-F-079, REQ-F-086: лише помилково створена картка без історії; слід видалення
    async deletePet(request, reply) {
      const actor = requireAdministrator(request);
      const { petId } = request.params as { petId: string };
      const { reason } = request.query as { reason: string };
      await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        const reviewed = await trx.selectFrom('pet_change_proposal').select('id').where('pet_id', '=', pet.id).where('decision', 'is not', null).limit(1).executeTakeFirst();
        const appointment = await trx.selectFrom('appointment').select('id').where('pet_id', '=', pet.id).limit(1).executeTakeFirst();
        const record = await trx.selectFrom('medical_record').select('id').where('pet_id', '=', pet.id).limit(1).executeTakeFirst();
        const recommendation = await trx.selectFrom('recommendation').select('id').where('pet_id', '=', pet.id).limit(1).executeTakeFirst();
        const referral = await trx.selectFrom('referral').select('id').where('pet_id', '=', pet.id).limit(1).executeTakeFirst();
        const event = await trx.selectFrom('pet_event').select('id').where('pet_id', '=', pet.id).limit(1).executeTakeFirst();
        const blocking = [
          ...(appointment ? ['appointments'] : []),
          ...(record ? ['medical_records'] : []),
          ...(recommendation ? ['recommendations'] : []),
          ...(referral ? ['referrals'] : []),
          ...(event ? ['pet_events'] : []),
          ...(reviewed ? ['change_proposals'] : []),
        ];
        if (blocking.length > 0) throw deletionBlocked(blocking);
        await trx
          .insertInto('deletion_trail')
          .values({ object_type: 'pet', object_id: pet.id, author_id: actor.id, deleted_at: deps.clock.now().toString(), reason })
          .execute();
        // Нерозглянута пропозиція видаляється каскадно; мікрочип звільняється.
        await trx.deleteFrom('pet').where('id', '=', pet.id).execute();
      });
      return reply.status(204).send();
    },
  };
}
