import { sql, type Kysely, type Selectable } from 'kysely';
import type { Database, MedicalData, MedicalRecordTable, MedicalRecordVersionTable } from '../../shared/db.ts';
import { forbidden, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import type { Actor } from '../../app.ts';
import { isVeterinarian } from '../access/authorization.ts';

type Db = Kysely<Database>;
export type RecordRow = Selectable<MedicalRecordTable>;
export type VersionRow = Selectable<MedicalRecordVersionTable>;
export type PetAccess = { id: string; current_owner_id: string | null };

export const CREATION_REASON = 'Створення запису';
export const DESCRIPTION_TYPE = 'огляд і лікування';

/**
 * Медичний доступ (REQ-F-054, REQ-NF-015): власник картки й будь-який ветеринар;
 * адміністратор і сторонній клієнт — ні. Перевіряється для кожного запиту.
 */
export function authorizeMedicalAccess(actor: Actor, pet: PetAccess): void {
  if (isVeterinarian(actor)) return;
  if (actor.type === 'client' && pet.current_owner_id === actor.id) return;
  throw forbidden();
}

/**
 * @returns тварину з поточним власником для перевірки доступу.
 * @throws {@link ApiError} `404`, якщо ідентифікатор не UUID або тварини немає.
 */
export async function findPetForAccess(db: Db, petId: string): Promise<PetAccess> {
  if (!isUuid(petId)) throw notFound();
  const pet = await db.selectFrom('pet').select(['id', 'current_owner_id']).where('id', '=', petId).executeTakeFirst();
  if (!pet) throw notFound();
  return pet;
}

/**
 * @param lock - блокувати рядок до кінця транзакції (`FOR UPDATE`).
 * @throws {@link ApiError} `404`, якщо запису немає.
 */
export async function findRecord(db: Db, recordId: string, lock = false): Promise<RecordRow> {
  if (!isUuid(recordId)) throw notFound();
  let query = db.selectFrom('medical_record').selectAll().where('id', '=', recordId);
  if (lock) query = query.forUpdate();
  const row = await query.executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

/** Версії записів з вкладеннями у порядку збереження. */
export async function loadVersions(db: Db, recordIds: string[]): Promise<Map<string, (VersionRow & { attachmentIds: string[] })[]>> {
  const result = new Map<string, (VersionRow & { attachmentIds: string[] })[]>();
  if (recordIds.length === 0) return result;
  const versions = await db.selectFrom('medical_record_version').selectAll().where('record_id', 'in', recordIds).orderBy('seq').execute();
  const links = versions.length === 0 ? [] : await db.selectFrom('medical_version_attachment').select(['version_id', 'attachment_id']).where('version_id', 'in', versions.map((v) => v.id)).orderBy('position').execute();
  for (const version of versions) {
    const entry = { ...version, attachmentIds: links.filter((l) => l.version_id === version.id).map((l) => l.attachment_id) };
    result.set(version.record_id, [...(result.get(version.record_id) ?? []), entry]);
  }
  return result;
}

const TEXT_KEYS = ['name', 'conclusion', 'source', 'reasonForVisit', 'examinationResults', 'diagnosis', 'treatment', 'diet'] as const;

/** Подання запису: поточний стан — остання версія; усі версії з причинами й вкладеннями (REQ-F-054, 059). */
export function toView(record: RecordRow, versions: (VersionRow & { attachmentIds: string[] })[]) {
  const current = versions.at(-1);
  const data: MedicalData = current?.data ?? {};
  const text = Object.fromEntries(TEXT_KEYS.filter((key) => typeof data[key] === 'string').map((key) => [key, data[key]]));
  return {
    id: record.id,
    petId: record.pet_id,
    appointmentId: record.appointment_id,
    authorId: record.author_id,
    recordType: record.record_type,
    createdAt: record.created_at.toISOString(),
    ...text,
    ...(data.performedDate !== undefined ? { performedDate: data.performedDate } : {}),
    ...(data.productName !== undefined ? { productName: data.productName } : {}),
    erroneous: current?.erroneous ?? false,
    versions: versions.map((v) => ({
      versionId: v.id,
      reason: v.reason,
      createdAt: v.created_at.toISOString(),
      recordData: v.data,
      attachmentIds: v.attachmentIds,
    })),
  };
}

export async function viewOf(db: Db, record: RecordRow) {
  return toView(record, (await loadVersions(db, [record.id])).get(record.id) ?? []);
}

/** Чи є в прийомі інший коректний (не помилковий) опис, окрім `exceptRecordId` (REQ-F-060). */
export async function hasOtherCorrectDescription(db: Db, appointmentId: string, exceptRecordId: string): Promise<boolean> {
  const { rows } = await sql<{ id: string }>`
    SELECT r.id FROM medical_record r
    JOIN LATERAL (SELECT v.erroneous FROM medical_record_version v WHERE v.record_id = r.id ORDER BY v.seq DESC LIMIT 1) cur ON true
    WHERE r.appointment_id = ${appointmentId} AND r.record_type = ${DESCRIPTION_TYPE} AND r.id <> ${exceptRecordId} AND cur.erroneous = false
    LIMIT 1`.execute(db);
  return rows.length > 0;
}

/** Чи є в прийомі коректний (не помилковий) опис огляду й лікування (REQ-F-046). */
export async function hasCorrectDescription(db: Db, appointmentId: string): Promise<boolean> {
  const { rows } = await sql<{ id: string }>`
    SELECT r.id FROM medical_record r
    JOIN LATERAL (SELECT v.erroneous FROM medical_record_version v WHERE v.record_id = r.id ORDER BY v.seq DESC LIMIT 1) cur ON true
    WHERE r.appointment_id = ${appointmentId} AND r.record_type = ${DESCRIPTION_TYPE} AND cur.erroneous = false
    LIMIT 1`.execute(db);
  return rows.length > 0;
}
