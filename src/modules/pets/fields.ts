/**
 * @fileoverview Поля картки тварини, їх перевірка та перетворення між API й БД.
 */

import { sql, type Selectable } from 'kysely';
import { Temporal } from '@js-temporal/polyfill';
import { CLINIC_TIME_ZONE, type Clock } from '../../shared/clock.ts';
import type { PetTable } from '../../shared/db.ts';
import { ApiError, invalidRequest, type ValidationIssue } from '../../shared/errors.ts';

/** Поля `PetPatch` / `PetCreate`, що описують саму картку (REQ-F-019, REQ-F-020). */
export const PET_FIELD_KEYS = ['name', 'species', 'sex', 'breed', 'breedUnknown', 'birthDate', 'birthYear', 'birthUnknown', 'passportNumber', 'microchip'] as const;

export interface PetPatch {
  name?: string;
  species?: string;
  sex?: 'Самець' | 'Самка' | 'Невідомо';
  breed?: string;
  breedUnknown?: boolean;
  birthDate?: string;
  birthYear?: number;
  birthUnknown?: boolean;
  passportNumber?: string;
  microchip?: string;
}

/** Колонки `pet`, що змінюються разом із даними картки. */
export type PetColumns = Partial<Pick<PetTable, 'name' | 'species' | 'sex' | 'breed' | 'breed_unknown' | 'birth_date' | 'birth_year' | 'birth_unknown' | 'passport_number' | 'microchip'>>;

export const PET_COLUMNS = [
  'id',
  'current_owner_id',
  'name',
  'species',
  'sex',
  'breed',
  'breed_unknown',
  sql<string | null>`birth_date::text`.as('birth_date'),
  'birth_year',
  'birth_unknown',
  'passport_number',
  'microchip',
  'data_confirmed',
  'verification_explanation',
  'deceased',
  'ownership_closed',
] as const;

export type PetRow = Omit<Selectable<PetTable>, 'created_at'>;

/** Логічне поле картки для порівняння з пропозицією (REQ-F-028): порода й народження — по одному полю. */
export function logicalField(key: string): string {
  if (key === 'breed' || key === 'breedUnknown') return 'breed';
  if (key === 'birthDate' || key === 'birthYear' || key === 'birthUnknown') return 'birth';
  return key;
}

export const microchipTaken = (status: 400 | 409) =>
  new ApiError(status, 'microchip_already_used', 'Цей номер мікрочипа вже зареєстровано. Зверніться до адміністратора клініки.');

const issue = (path: string, rule: string): ValidationIssue => ({ in: 'body', path: `/${path}`, rule });

/** Неприпустимі ключі (поза PetPatch) відхиляються, а не відкидаються мовчки. */
export function rejectUnknownKeys(body: object, allowed: readonly string[]): void {
  const extra = Object.keys(body).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw invalidRequest([issue(extra, 'not_editable')]);
}

/** Дата й рік народження не пізніші за поточні за Europe/Kyiv (REQ-F-019, REQ-NF-003). */
export function validateBirth(patch: Pick<PetPatch, 'birthDate' | 'birthYear'>, clock: Clock): void {
  const today = clock.now().toZonedDateTimeISO(CLINIC_TIME_ZONE).toPlainDate();
  if (patch.birthDate !== undefined) {
    let date: Temporal.PlainDate;
    try {
      date = Temporal.PlainDate.from(patch.birthDate, { overflow: 'reject' });
    } catch {
      throw invalidRequest([issue('birthDate', 'format')]);
    }
    if (Temporal.PlainDate.compare(date, today) > 0) throw invalidRequest([issue('birthDate', 'future')]);
  }
  if (patch.birthYear !== undefined && patch.birthYear > today.year) throw invalidRequest([issue('birthYear', 'future')]);
}

/**
 * Рік народження — число, а не рядок: схема приводить типи, тож перевіряється тіло до приведення (REQ-F-019).
 * Шукається на будь-якій глибині (`proposedData`, `correctedData`).
 */
export function checkSubmittedTypes(submitted: unknown): void {
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'birthYear' && (typeof value !== 'number' || !Number.isInteger(value))) throw invalidRequest([issue('birthYear', 'type')]);
      visit(value);
    }
  };
  visit(submitted);
}

/** Колонки за значеннями PetPatch; нове значення породи чи народження замінює попередній спосіб вказання. */
export function patchToColumns(patch: PetPatch): PetColumns {
  const columns: PetColumns = {};
  if (patch.name !== undefined) columns.name = patch.name;
  if (patch.species !== undefined) columns.species = patch.species;
  if (patch.sex !== undefined) columns.sex = patch.sex;
  if (patch.breed !== undefined) Object.assign(columns, { breed: patch.breed, breed_unknown: false });
  if (patch.breedUnknown === true) Object.assign(columns, { breed: null, breed_unknown: true });
  if (patch.birthDate !== undefined) Object.assign(columns, { birth_date: patch.birthDate, birth_year: null, birth_unknown: false });
  if (patch.birthYear !== undefined) Object.assign(columns, { birth_date: null, birth_year: patch.birthYear, birth_unknown: false });
  if (patch.birthUnknown === true) Object.assign(columns, { birth_date: null, birth_year: null, birth_unknown: true });
  if (patch.passportNumber !== undefined) columns.passport_number = patch.passportNumber;
  if (patch.microchip !== undefined) columns.microchip = patch.microchip;
  return columns;
}

export interface ProposalView {
  id: string;
  petId: string;
  proposedData: Record<string, unknown>;
  /** Відсутнє, доки пропозицію не розглянуто (enum контракту не містить null). */
  decision?: 'approved' | 'rejected';
  rejectionReason?: string;
}

/** Картка у форматі `Pet`; відсутні значення не виводяться, пропозиції — окремо від чинних полів. */
export function toPet(row: PetRow, proposals: ProposalView[]) {
  return {
    id: row.id,
    name: row.name,
    species: row.species,
    sex: row.sex,
    ...(row.breed === null ? { breedUnknown: true } : { breed: row.breed }),
    ...(row.birth_date !== null ? { birthDate: row.birth_date } : row.birth_year !== null ? { birthYear: row.birth_year } : { birthUnknown: true }),
    ...(row.passport_number === null ? {} : { passportNumber: row.passport_number }),
    ...(row.microchip === null ? {} : { microchip: row.microchip }),
    currentOwnerId: row.current_owner_id,
    dataConfirmed: row.data_confirmed,
    ...(row.verification_explanation === null ? {} : { verificationExplanation: row.verification_explanation }),
    deceased: row.deceased,
    ownershipClosed: row.ownership_closed,
    needsChangeReview: proposals.some((p) => p.decision === undefined),
    changeProposals: proposals,
  };
}
