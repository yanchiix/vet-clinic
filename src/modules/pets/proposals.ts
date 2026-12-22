/**
 * @fileoverview Пропозиції клієнта щодо зміни підтверджених даних тварини.
 */

import type { Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { conflict, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUniqueViolation, type Database } from '../../shared/db.ts';
import { isUuid } from '../../shared/input.ts';
import { requireClient, requireStaff } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { applyPatch, authorizePetAccess, findPet, loadProposals, toProposalView } from './access.ts';
import { PET_FIELD_KEYS, checkSubmittedTypes, rejectUnknownKeys, validateBirth, type PetPatch } from './fields.ts';

const PROPOSAL_COLUMNS = ['id', 'pet_id', 'proposed_data', 'decision', 'rejection_reason'] as const;

type Db = Kysely<Database>;

export function createProposalHandlers(deps: ModuleDeps): Handlers {
  /** Пропозиція цієї картки; чужа чи неіснуюча — 404 (підстановка ідентифікаторів, REQ-NF-015). */
  const findProposal = (db: Db, petId: string, proposalId: string, lock = false) => {
    if (!isUuid(proposalId)) throw notFound();
    let query = db.selectFrom('pet_change_proposal').select(PROPOSAL_COLUMNS).where('id', '=', proposalId).where('pet_id', '=', petId);
    if (lock) query = query.forUpdate();
    return query.executeTakeFirst();
  };
  const requireProposal = async (db: Db, petId: string, proposalId: string, lock = false) => {
    const row = await findProposal(db, petId, proposalId, lock);
    if (!row) throw notFound();
    return row;
  };
  const checkProposedData = (proposedData: PetPatch) => {
    rejectUnknownKeys(proposedData, PET_FIELD_KEYS);
    validateBirth(proposedData, deps.clock);
  };

  return {
    // REQ-F-026, REQ-F-080: клієнт із правом на картку та працівники
    async listPetChangeProposals(request, reply) {
      const { petId } = request.params as { petId: string };
      const { pending } = request.query as { pending?: boolean };
      const pet = await findPet(deps.db, petId);
      authorizePetAccess(request, pet);
      const items = (await loadProposals(deps.db, pet.id)).filter((p) => pending !== true || p.decision === undefined);
      return reply.status(200).send({ items });
    },

    async getPetChangeProposal(request, reply) {
      const { petId, proposalId } = request.params as { petId: string; proposalId: string };
      const pet = await findPet(deps.db, petId);
      authorizePetAccess(request, pet);
      return reply.status(200).send(toProposalView(await requireProposal(deps.db, pet.id, proposalId)));
    },

    // REQ-F-026: після підтвердження; одна нерозглянута пропозиція на картку (індекс БД)
    async createPetChangeProposal(request, reply) {
      requireClient(request);
      checkSubmittedTypes(request.submittedBody);
      const { petId } = request.params as { petId: string };
      const { proposedData } = request.body as { proposedData: PetPatch };
      const view = await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        authorizePetAccess(request, pet);
        // До першого підтвердження клієнт змінює дані напряму (REQ-F-022).
        if (!pet.data_confirmed || pet.deceased || pet.ownership_closed) throw conflict();
        checkProposedData(proposedData);
        try {
          const row = await trx
            .insertInto('pet_change_proposal')
            .values({ pet_id: pet.id, proposed_data: JSON.stringify(proposedData), decision: null, rejection_reason: null, created_at: deps.clock.now().toString(), decided_at: null, decided_by: null })
            .returning(PROPOSAL_COLUMNS)
            .executeTakeFirstOrThrow();
          return toProposalView(row);
        } catch (error) {
          if (isUniqueViolation(error)) throw conflict();
          throw error;
        }
      });
      return reply.status(201).send(view);
    },

    // REQ-F-080: лише автор і лише до рішення; перша збережена дія виграє (REQ-F-029)
    async updatePetChangeProposal(request, reply) {
      requireClient(request);
      checkSubmittedTypes(request.submittedBody);
      const { petId, proposalId } = request.params as { petId: string; proposalId: string };
      const { proposedData } = request.body as { proposedData: PetPatch };
      const outcome = await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        authorizePetAccess(request, pet);
        const row = await requireProposal(trx, pet.id, proposalId, true);
        if (row.decision !== null) return { conflict: toProposalView(row) };
        checkProposedData(proposedData);
        const updated = await trx
          .updateTable('pet_change_proposal')
          .set({ proposed_data: JSON.stringify(proposedData) })
          .where('id', '=', row.id)
          .returning(PROPOSAL_COLUMNS)
          .executeTakeFirstOrThrow();
        return { ok: toProposalView(updated) };
      });
      return outcome.conflict ? reply.status(409).send(outcome.conflict) : reply.status(200).send(outcome.ok);
    },

    // REQ-F-080: відкликана пропозиція видаляється, позначка потреби перевірки зникає
    async withdrawPetChangeProposal(request, reply) {
      requireClient(request);
      const { petId, proposalId } = request.params as { petId: string; proposalId: string };
      const conflicting = await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        authorizePetAccess(request, pet);
        const row = await requireProposal(trx, pet.id, proposalId, true);
        if (row.decision !== null) return toProposalView(row);
        await trx.deleteFrom('pet_change_proposal').where('id', '=', row.id).execute();
        return undefined;
      });
      return conflicting ? reply.status(409).send(conflicting) : reply.status(204).send();
    },

    // REQ-F-027, REQ-F-029: усе або нічого; лише перше рішення зберігається
    async decidePetChangeProposal(request, reply) {
      const actor = requireStaff(request);
      const { petId, proposalId } = request.params as { petId: string; proposalId: string };
      const body = request.body as { decision: 'approved' | 'rejected'; reason?: string };
      if (body.decision === 'rejected' && !body.reason) throw invalidRequest([{ in: 'body', path: '/reason', rule: 'required' }]);
      const outcome = await deps.db.transaction().execute(async (trx) => {
        const pet = await findPet(trx, petId, true);
        const row = await requireProposal(trx, pet.id, proposalId, true);
        if (row.decision !== null) return { conflict: toProposalView(row) };
        if (body.decision === 'approved') {
          // Валідація за чинним часом і мікрочипом (REQ-F-020); помилка залишає пропозицію нерозглянутою.
          validateBirth(row.proposed_data, deps.clock);
          await applyPatch(trx, pet.id, row.proposed_data);
        }
        const decided = await trx
          .updateTable('pet_change_proposal')
          .set({
            decision: body.decision,
            rejection_reason: body.decision === 'rejected' ? (body.reason as string) : null,
            decided_at: deps.clock.now().toString(),
            decided_by: actor.id,
          })
          .where('id', '=', row.id)
          .returning(PROPOSAL_COLUMNS)
          .executeTakeFirstOrThrow();
        return { ok: toProposalView(decided) };
      });
      return outcome.conflict ? reply.status(409).send(outcome.conflict) : reply.status(200).send(outcome.ok);
    },
  };
}
