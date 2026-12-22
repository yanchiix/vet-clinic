/**
 * @fileoverview Картки тварин: створення, читання, зміна, підтвердження даних.
 */

import type { Handlers } from '../../app.ts';
import { isUniqueViolation } from '../../shared/db.ts';
import { forbidden, invalidRequest } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import type { ModuleDeps } from '../deps.ts';
import { requireStaff } from '../access/authorization.ts';
import { applyPatch, authorizePetAccess, findPet, loadProposals } from './access.ts';
import { PET_COLUMNS, PET_FIELD_KEYS, checkSubmittedTypes, logicalField, microchipTaken, patchToColumns, rejectUnknownKeys, toPet, validateBirth, type PetPatch } from './fields.ts';

type PetCreate = PetPatch & { clientId?: string; passportAvailableConfirmed?: boolean };

const isForeignKeyViolation = (error: unknown) => (error as { code?: string }).code === '23503';

const OVERRIDDEN_REASON = 'Пропозицію визнано неактуальною: працівник виправив дані картки.';

export function createPetCardHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-019–023: клієнт створює непідтверджену картку для себе, працівник — підтверджену для клієнта
    async createPet(request, reply) {
      const actor = request.actor;
      const body = request.body as PetCreate;
      checkSubmittedTypes(request.submittedBody);
      rejectUnknownKeys(body, [...PET_FIELD_KEYS, 'clientId', 'passportAvailableConfirmed']);
      let ownerId: string;
      let confirmed: boolean;
      if (actor.type === 'client') {
        // Клієнт додає лише власну тварину й підтверджує наявність паспорта (REQ-F-022).
        if (body.clientId !== undefined || body.passportAvailableConfirmed !== true) {
          throw invalidRequest([{ in: 'body', path: body.clientId !== undefined ? '/clientId' : '/passportAvailableConfirmed', rule: 'not_allowed' }]);
        }
        ownerId = actor.id;
        confirmed = false;
      } else if (actor.type === 'staff') {
        if (body.clientId === undefined || !isUuid(body.clientId)) throw invalidRequest([{ in: 'body', path: '/clientId', rule: 'format' }]);
        ownerId = body.clientId;
        confirmed = true;
      } else {
        throw invalidRequest();
      }
      validateBirth(body, deps.clock);
      try {
        const row = await deps.db
          .insertInto('pet')
          .values({
            current_owner_id: ownerId,
            name: body.name as string,
            species: body.species as string,
            sex: body.sex as 'Самець' | 'Самка' | 'Невідомо',
            breed: null,
            breed_unknown: false,
            birth_date: null,
            birth_year: null,
            birth_unknown: false,
            passport_number: null,
            microchip: null,
            data_confirmed: confirmed,
            verification_explanation: null,
            created_at: deps.clock.now().toString(),
            ...patchToColumns(body),
          })
          .returning(PET_COLUMNS)
          .executeTakeFirstOrThrow();
        return reply.status(201).send(toPet(row, []));
      } catch (error) {
        // Унікальність мікрочипа забезпечує БД, зокрема при одночасних запитах (REQ-F-020).
        if (isUniqueViolation(error)) throw microchipTaken(409);
        if (isForeignKeyViolation(error)) throw invalidRequest([{ in: 'body', path: '/clientId', rule: 'unknown_client' }]);
        throw error;
      }
    },

    // REQ-NF-015: власник-клієнт або працівник; медичного змісту картка не містить
    async getPet(request, reply) {
      const { petId } = request.params as { petId: string };
      const pet = await findPet(deps.db, petId);
      authorizePetAccess(request, pet);
      return reply.status(200).send(toPet(pet, await loadProposals(deps.db, pet.id)));
    },

    // REQ-F-022, REQ-F-028: клієнт — лише до першого підтвердження; працівник — будь-які дані
    async updateUnconfirmedPet(request, reply) {
      const { petId } = request.params as { petId: string };
      const body = request.body as PetPatch;
      checkSubmittedTypes(request.submittedBody);
      rejectUnknownKeys(body, PET_FIELD_KEYS);
      const view = await deps.db.transaction().execute(async (trx) => {
        // Блокування картки впорядковує одночасні зміни, рішення й видалення.
        const pet = await findPet(trx, petId, true);
        authorizePetAccess(request, pet);
        if (request.actor.type === 'client' && (pet.data_confirmed || pet.deceased || pet.ownership_closed)) throw forbidden();
        validateBirth(body, deps.clock);
        await applyPatch(trx, pet.id, body);
        if (request.actor.type === 'staff') {
          // REQ-F-028: зміна поля з нерозглянутої пропозиції робить усю пропозицію неактуальною.
          const touched = new Set(Object.keys(body).map(logicalField));
          const pending = await trx
            .selectFrom('pet_change_proposal')
            .select(['id', 'proposed_data'])
            .where('pet_id', '=', pet.id)
            .where('decision', 'is', null)
            .forUpdate()
            .executeTakeFirst();
          if (pending && Object.keys(pending.proposed_data).some((key) => touched.has(logicalField(key)))) {
            await trx
              .updateTable('pet_change_proposal')
              .set({ decision: 'rejected', rejection_reason: OVERRIDDEN_REASON, decided_at: deps.clock.now().toString() })
              .where('id', '=', pending.id)
              .execute();
          }
        }
        return toPet(await findPet(trx, pet.id), await loadProposals(trx, pet.id));
      });
      return reply.status(200).send(view);
    },

    // REQ-F-024: лише працівник; підтвердження або пояснення для клієнта
    async verifyPetData(request, reply) {
      requireStaff(request);
      const { petId } = request.params as { petId: string };
      const body = request.body as { confirmed: boolean; correctedData?: PetPatch; explanation?: string };
      checkSubmittedTypes(request.submittedBody);
      if (body.correctedData) rejectUnknownKeys(body.correctedData, PET_FIELD_KEYS);
      const view = await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        // «Перша перевірка»: підтверджені дані далі виправляються напряму (REQ-F-028).
        if (pet.data_confirmed) throw invalidRequest([{ in: 'body', path: '/confirmed', rule: 'already_confirmed' }]);
        const corrected = body.correctedData ?? {};
        validateBirth(corrected, deps.clock);
        await applyPatch(trx, pet.id, corrected, {
          data_confirmed: body.confirmed,
          verification_explanation: body.confirmed ? null : (body.explanation ?? null),
        });
        return toPet(await findPet(trx, pet.id), await loadProposals(trx, pet.id));
      });
      return reply.status(200).send(view);
    },
  };
}
