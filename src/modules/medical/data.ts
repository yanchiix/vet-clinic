/**
 * @fileoverview Поля даних медичних записів за типами.
 */

import type { MedicalData, MedicalRecordType } from '../../shared/db.ts';
import { invalidRequest } from '../../shared/errors.ts';
import { parseDate } from '../appointments/time.ts';

export type StandaloneType = Exclude<MedicalRecordType, 'огляд і лікування'>;

export const STANDALONE_TYPES: readonly StandaloneType[] = ['аналіз', 'обстеження', 'щеплення', 'обробка', 'історична процедура'];

/** Поля опису огляду й лікування прийому (REQ-F-055, REQ-F-063). */
export const DESCRIPTION_KEYS = ['reasonForVisit', 'examinationResults', 'diagnosis', 'treatment', 'diet'] as const;
/** Поля результатів і процедур (REQ-F-056, REQ-F-061, REQ-F-062). */
export const STANDALONE_KEYS = ['name', 'performedDate', 'conclusion', 'source', 'productName'] as const;

const bad = (path: string, rule: string) => invalidRequest([{ in: 'body', path: `/${path}`, rule }]);

const isFilled = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const has = (data: Record<string, unknown>, key: string) => Object.hasOwn(data, key);

function requireDate(data: Record<string, unknown>, key: 'performedDate', nullable: boolean): void {
  const value = data[key];
  if (value === null && nullable) return;
  if (typeof value !== 'string' || !parseDate(value)) throw bad(key, 'date');
}

/**
 * Перевіряє результат чи процедуру за видом (REQ-F-056, 061, 062) і повертає вміст версії.
 * - аналіз/обстеження: назва й дата; без джерела й препарату;
 * - щеплення/обробка клініки: назва, дата й препарат (невідомі значення їх не замінюють); без джерела;
 * - історична процедура: ключі name, performedDate, source, productName задано явно; `null` — явно невідомо,
 *   окрім джерела, яке обов’язкове (REQ-F-062).
 */
export function validateStandalone(recordType: StandaloneType, input: Record<string, unknown>): MedicalData {
  const data: MedicalData = { recordType };
  if (has(input, 'conclusion')) {
    if (typeof input['conclusion'] !== 'string') throw bad('conclusion', 'type');
    data.conclusion = input['conclusion'];
  }
  if (recordType === 'історична процедура') {
    for (const key of ['name', 'performedDate', 'source', 'productName']) if (!has(input, key)) throw bad(key, 'required');
    if (input['name'] !== null && !isFilled(input['name'])) throw bad('name', 'type');
    if (input['productName'] !== null && !isFilled(input['productName'])) throw bad('productName', 'type');
    if (!isFilled(input['source'])) throw bad('source', 'required');
    requireDate(input, 'performedDate', true);
    return { ...data, name: input['name'] as string | null, performedDate: input['performedDate'] as string | null, source: input['source'], productName: input['productName'] as string | null };
  }
  if (!isFilled(input['name'])) throw bad('name', 'required');
  requireDate(input, 'performedDate', false);
  if (has(input, 'source')) throw bad('source', 'not_allowed');
  const clinic = recordType === 'щеплення' || recordType === 'обробка';
  if (clinic) {
    if (!isFilled(input['productName'])) throw bad('productName', 'required');
  } else if (has(input, 'productName')) {
    throw bad('productName', 'not_allowed');
  }
  return { ...data, name: input['name'], performedDate: input['performedDate'] as string, ...(clinic ? { productName: input['productName'] as string } : {}) };
}

/** Тіло створення опису прийому: обов’язкові причина звернення й результати огляду (REQ-F-055). */
export function validateDescription(input: Record<string, unknown>): MedicalData {
  if (!isFilled(input['reasonForVisit'])) throw bad('reasonForVisit', 'required');
  if (!isFilled(input['examinationResults'])) throw bad('examinationResults', 'required');
  const data: MedicalData = { reasonForVisit: input['reasonForVisit'], examinationResults: input['examinationResults'] };
  for (const key of ['diagnosis', 'treatment', 'diet'] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') throw bad(key, 'type');
    data[key] = input[key];
  }
  return data;
}

/** Нова версія: незазначені поля зберігаються, поля чужого виду запису відхиляються (REQ-F-059). */
export function mergeRevision(current: MedicalData, description: boolean, patch: Record<string, unknown>): { data: MedicalData; changed: boolean } {
  const allowed: readonly string[] = description ? DESCRIPTION_KEYS : STANDALONE_KEYS;
  const known = [...DESCRIPTION_KEYS, ...STANDALONE_KEYS];
  const merged: Record<string, unknown> = { ...current };
  for (const key of known) {
    if (patch[key] === undefined) continue;
    if (!allowed.includes(key)) throw bad(key, 'not_applicable');
    merged[key] = patch[key];
  }
  if (description) {
    for (const key of DESCRIPTION_KEYS) if (merged[key] !== undefined && typeof merged[key] !== 'string') throw bad(key, 'type');
    return { data: merged as MedicalData, changed: true };
  }
  return { data: validateStandalone(current.recordType as StandaloneType, merged), changed: true };
}
