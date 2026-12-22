/**
 * @fileoverview Пошук картки тварини та представлення пропозицій змін.
 */

import type { FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import { isUniqueViolation, type Database, type PetTable } from '../../shared/db.ts';
import { forbidden, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import { PET_COLUMNS, microchipTaken, patchToColumns, type PetPatch, type PetRow, type ProposalView } from './fields.ts';

type Db = Kysely<Database>;

/** Картка за ідентифікатором; не UUID або немає в БД — 404. З `lock` рядок блокується до кінця транзакції. */
export async function findPet(db: Db, petId: string, lock = false): Promise<PetRow> {
  if (!isUuid(petId)) throw notFound();
  let query = db.selectFrom('pet').select(PET_COLUMNS).where('id', '=', petId);
  if (lock) query = query.forUpdate();
  const pet = (await query.executeTakeFirst()) as PetRow | undefined;
  if (!pet) throw notFound();
  return pet;
}

/**
 * REQ-NF-015: працівник бачить будь-яку картку; клієнт — лише картку, де він поточний власник.
 * Перевірка виконується для кожного запиту за ідентифікатором картки.
 */
export function authorizePetAccess(request: FastifyRequest, pet: Pick<PetRow, 'current_owner_id'>): void {
  const actor = request.actor;
  if (actor.type === 'staff') return;
  if (actor.type === 'client' && pet.current_owner_id === actor.id) return;
  throw forbidden();
}

export function toProposalView(row: {
  id: string;
  pet_id: string;
  proposed_data: Record<string, unknown>;
  decision: 'approved' | 'rejected' | null;
  rejection_reason: string | null;
}): ProposalView {
  return {
    id: row.id,
    petId: row.pet_id,
    proposedData: row.proposed_data,
    ...(row.decision === null ? {} : { decision: row.decision }),
    ...(row.rejection_reason === null ? {} : { rejectionReason: row.rejection_reason }),
  };
}

/** Усі подані пропозиції картки в порядку подання. */
export async function loadProposals(db: Db, petId: string): Promise<ProposalView[]> {
  const rows = await db
    .selectFrom('pet_change_proposal')
    .select(['id', 'pet_id', 'proposed_data', 'decision', 'rejection_reason'])
    .where('pet_id', '=', petId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map(toProposalView);
}

/**
 * Змінює дані картки за PetPatch. Дубль мікрочипа відхиляється індексом БД (REQ-F-020):
 * помилка перериває транзакцію виклику, тож жодна з пов’язаних змін не зберігається.
 */
export async function applyPatch(
  db: Db,
  petId: string,
  patch: PetPatch,
  extra: Partial<Pick<PetTable, 'data_confirmed' | 'verification_explanation'>> = {},
): Promise<void> {
  const columns = { ...patchToColumns(patch), ...extra };
  if (Object.keys(columns).length === 0) return;
  try {
    await db.updateTable('pet').set(columns).where('id', '=', petId).execute();
  } catch (error) {
    if (isUniqueViolation(error)) throw microchipTaken(400);
    throw error;
  }
}
