/**
 * @fileoverview Медичні записи та їх версії; видалення заборонене (REQ-F-060, REQ-F-083).
 */

import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import type { FileStorage } from '../../integrations/ports.ts';
import type { Database, MedicalData, MedicalRecordType } from '../../shared/db.ts';
import { ApiError, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid } from '../../shared/input.ts';
import type { ModuleDeps } from '../deps.ts';
import { STANDALONE_TYPES, mergeRevision, validateDescription, validateStandalone, type StandaloneType } from './data.ts';
import { EXTENSIONS, requireAllowedFormats, type AttachmentType } from './formats.ts';
import {
  CREATION_REASON,
  DESCRIPTION_TYPE,
  authorizeMedicalAccess,
  findPetForAccess,
  findRecord,
  hasOtherCorrectDescription,
  loadVersions,
  toView,
  viewOf,
} from './repository.ts';
import { MAX_FILE_BYTES } from './uploads.ts';
import { isVeterinarian } from '../access/authorization.ts';

type Db = Kysely<Database>;
type Actor = import('../../app.ts').Actor;

/** Найбільше число вкладень у версії (REQ-F-057). */
const MAX_ATTACHMENTS = 5;

interface StoredFile {
  key: string;
  contentType: AttachmentType;
  size: number;
}

const asObject = (value: unknown, path: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidRequest([{ in: 'body', path, rule: 'type' }]);
  return value as Record<string, unknown>;
};

function requireVeterinarian(actor: Actor): { id: string } {
  if (!isVeterinarian(actor)) throw forbidden();
  return actor;
}

const storageFailure = () => new ApiError(502, 'storage_unavailable', 'Не вдалося зберегти файли. Повторіть спробу або вилучіть проблемний файл.');

async function removeQuietly(files: FileStorage, keys: string[]): Promise<void> {
  await Promise.allSettled(keys.map((key) => files.remove(key)));
}

/** Зберігає файли під ключами-UUID; при помилці вилучає вже збережені (часткове завантаження не лишається). */
async function storeFiles(files: FileStorage, uploads: Buffer[], types: AttachmentType[]): Promise<StoredFile[]> {
  const stored: StoredFile[] = [];
  try {
    for (const [index, data] of uploads.entries()) {
      const key = randomUUID();
      stored.push({ key, contentType: types[index] as AttachmentType, size: data.length });
      await files.put(key, data);
    }
  } catch {
    await removeQuietly(files, stored.map((s) => s.key));
    throw storageFailure();
  }
  return stored;
}

/** Нова версія з вкладеннями: перенесені зберігають порядок, нові додаються після них. */
async function insertVersion(
  trx: Db,
  input: { recordId: string; seq: number; reason: string; erroneous: boolean; data: MedicalData; carried: string[]; added: StoredFile[]; now: string },
): Promise<void> {
  const version = await trx
    .insertInto('medical_record_version')
    .values({ record_id: input.recordId, seq: input.seq, reason: input.reason, erroneous: input.erroneous, data: JSON.stringify(input.data), created_at: input.now })
    .returning('id')
    .executeTakeFirstOrThrow();
  const created = input.added.length === 0
    ? []
    : await trx
        .insertInto('medical_attachment')
        .values(input.added.map((f) => ({ record_id: input.recordId, storage_key: f.key, content_type: f.contentType, size_bytes: f.size, created_at: input.now })))
        .returning(['id', 'storage_key'])
        .execute();
  const order = [...input.carried, ...input.added.map((f) => created.find((c) => c.storage_key === f.key)?.id as string)];
  if (order.length > 0) {
    await trx.insertInto('medical_version_attachment').values(order.map((attachment_id, position) => ({ version_id: version.id, attachment_id, position }))).execute();
  }
}

/** Вкладення поточної версії записа у порядку збереження. */
async function currentAttachmentIds(db: Db, recordId: string): Promise<string[]> {
  const versions = (await loadVersions(db, [recordId])).get(recordId) ?? [];
  return versions.at(-1)?.attachmentIds ?? [];
}

/** Вилучення — лише з поточної версії; після змін у версії не більше 5 файлів (REQ-F-057, REQ-F-058). */
function planAttachments(current: string[], remove: string[], addedCount: number): string[] {
  for (const id of remove) {
    if (!current.includes(id)) throw invalidRequest([{ in: 'body', path: '/removeAttachmentIds', rule: 'unknown_attachment' }]);
  }
  const carried = current.filter((id) => !remove.includes(id));
  if (carried.length + addedCount > MAX_ATTACHMENTS) throw invalidRequest([{ in: 'body', path: '/files', rule: 'max_items' }]);
  return carried;
}

export function createMedicalRecordHandlers(deps: ModuleDeps): Handlers {
  const { db, files } = deps;

  /** Створення результату чи процедури без обов’язкового прийому (REQ-F-056, 061, 062), з вкладеннями або без. */
  async function createStandalone(actor: Actor, petId: string, input: Record<string, unknown>, uploads: Buffer[]) {
    const author = requireVeterinarian(actor);
    const pet = await findPetForAccess(db, petId);
    const recordType = input['recordType'];
    if (typeof recordType !== 'string' || !STANDALONE_TYPES.includes(recordType as StandaloneType)) throw invalidRequest([{ in: 'body', path: '/recordType', rule: 'enum' }]);
    const data = validateStandalone(recordType as StandaloneType, input);
    const appointmentId = input['appointmentId'];
    if (appointmentId !== undefined && appointmentId !== null) {
      const linked = typeof appointmentId === 'string' && isUuid(appointmentId) ? await db.selectFrom('appointment').select('pet_id').where('id', '=', appointmentId).executeTakeFirst() : undefined;
      if (linked?.pet_id !== pet.id) throw invalidRequest([{ in: 'body', path: '/appointmentId', rule: 'unknown' }]);
    }
    if (uploads.length > MAX_ATTACHMENTS) throw invalidRequest([{ in: 'body', path: '/files', rule: 'max_items' }]);
    const types = requireAllowedFormats(uploads);
    const stored = await storeFiles(files, uploads, types);
    const now = deps.clock.now().toString();
    try {
      const record = await db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('medical_record')
          .values({ pet_id: pet.id, appointment_id: (appointmentId as string | null | undefined) ?? null, author_id: author.id, record_type: recordType as MedicalRecordType, created_at: now })
          .returningAll()
          .executeTakeFirstOrThrow();
        await insertVersion(trx, { recordId: row.id, seq: 1, reason: CREATION_REASON, erroneous: false, data, carried: [], added: stored, now });
        return row;
      });
      return await viewOf(db, record);
    } catch (error) {
      await removeQuietly(files, stored.map((s) => s.key));
      throw error;
    }
  }

  return {
    // REQ-F-055, REQ-F-063: лише призначений ветеринар; збереження не змінює статус прийому
    async createAppointmentMedicalRecord(request, reply) {
      const author = requireVeterinarian(request.actor);
      const { appointmentId } = request.params as { appointmentId: string };
      const appointment = isUuid(appointmentId) ? await db.selectFrom('appointment').select(['id', 'pet_id', 'veterinarian_id']).where('id', '=', appointmentId).executeTakeFirst() : undefined;
      if (!appointment) throw notFound();
      if (appointment.veterinarian_id !== author.id) throw forbidden();
      const data = validateDescription(asObject(request.body, '/'));
      const now = deps.clock.now().toString();
      const record = await db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('medical_record')
          .values({ pet_id: appointment.pet_id, appointment_id: appointment.id, author_id: author.id, record_type: DESCRIPTION_TYPE, created_at: now })
          .returningAll()
          .executeTakeFirstOrThrow();
        await insertVersion(trx, { recordId: row.id, seq: 1, reason: CREATION_REASON, erroneous: false, data, carried: [], added: [], now });
        return row;
      });
      return reply.status(201).send(await viewOf(db, record));
    },

    async createPetMedicalRecord(request, reply) {
      const { petId } = request.params as { petId: string };
      return reply.status(201).send(await createStandalone(request.actor, petId, asObject(request.body, '/'), []));
    },

    // REQ-F-056, REQ-F-057, REQ-F-058: запис і всі файли зберігаються узгоджено
    async createMedicalRecordWithAttachments(request, reply) {
      requireVeterinarian(request.actor);
      const { petId } = request.params as { petId: string };
      const upload = request.upload;
      let record: unknown;
      try {
        record = JSON.parse(upload?.record ?? '');
      } catch {
        throw invalidRequest([{ in: 'body', path: '/record', rule: 'json' }]);
      }
      return reply.status(201).send(await createStandalone(request.actor, petId, asObject(record, '/record'), upload?.files ?? []));
    },

    // REQ-F-054: власник картки й ветеринари; адміністратор — ні
    async listPetMedicalRecords(request, reply) {
      const { petId } = request.params as { petId: string };
      const pet = await findPetForAccess(db, petId);
      authorizeMedicalAccess(request.actor, pet);
      const records = await db.selectFrom('medical_record').selectAll().where('pet_id', '=', pet.id).orderBy('created_at').orderBy('id').execute();
      const versions = await loadVersions(db, records.map((r) => r.id));
      return reply.status(200).send({ items: records.map((r) => toView(r, versions.get(r.id) ?? [])) });
    },

    async getMedicalRecord(request, reply) {
      const { recordId } = request.params as { recordId: string };
      const record = await findRecord(db, recordId);
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, record.pet_id));
      return reply.status(200).send(await viewOf(db, record));
    },

    // REQ-F-083, REQ-F-060: фізичне видалення заборонене для будь-якої ролі
    async deleteMedicalRecord(request) {
      const { recordId } = request.params as { recordId: string };
      const record = await findRecord(db, recordId);
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, record.pet_id));
      throw new ApiError(409, 'medical_record_deletion_forbidden', 'Медичний запис не видаляється. Позначте його помилковим із причиною.', {
        alternative: 'PATCH /medical-records/{recordId}',
        requirement: 'REQ-F-060',
      });
    },

    // REQ-F-059, REQ-F-060, REQ-F-058: лише автор; причина обов’язкова; попередня версія й файли зберігаються
    async reviseMedicalRecord(request, reply) {
      const author = requireVeterinarian(request.actor);
      const { recordId } = request.params as { recordId: string };
      const body = asObject((request.body as { record?: unknown }).record, '/record');
      const upload = request.upload ?? { record: undefined, files: [], removeAttachmentIds: [] };
      const before = await findRecord(db, recordId);
      if (before.author_id !== author.id) throw forbidden();
      planAttachments(await currentAttachmentIds(db, before.id), upload.removeAttachmentIds, upload.files.length);
      const types = requireAllowedFormats(upload.files);
      const stored = await storeFiles(files, upload.files, types);
      const now = deps.clock.now().toString();
      try {
        await db.transaction().execute(async (trx) => {
          // Блокування запису впорядковує одночасні виправлення: кожне дає власну версію.
          const record = await findRecord(trx, recordId, true);
          const versions = (await loadVersions(trx, [record.id])).get(record.id) ?? [];
          const latest = versions.at(-1);
          if (!latest) throw notFound();
          const carried = planAttachments(latest.attachmentIds, upload.removeAttachmentIds, stored.length);
          const description = record.record_type === DESCRIPTION_TYPE;
          const { data } = mergeRevision(latest.data, description, body);
          const erroneous = typeof body['erroneous'] === 'boolean' ? body['erroneous'] : latest.erroneous;
          if (description && record.appointment_id) {
            const appointment = await trx.selectFrom('appointment').select('status').where('id', '=', record.appointment_id).forNoKeyUpdate().executeTakeFirst();
            if (appointment?.status === 'Проведений') {
              // Для проведеного прийому коректний опис не спорожнюється й не замінюється помилковим без заміни.
              for (const key of ['reasonForVisit', 'examinationResults'] as const) {
                if (!data[key]) throw invalidRequest([{ in: 'body', path: `/${key}`, rule: 'required_for_conducted' }]);
              }
              if (erroneous && !latest.erroneous && !(await hasOtherCorrectDescription(trx, record.appointment_id, record.id))) {
                throw invalidRequest([{ in: 'body', path: '/erroneous', rule: 'sole_correct_description' }]);
              }
            }
          }
          await insertVersion(trx, { recordId: record.id, seq: latest.seq + 1, reason: body['reason'] as string, erroneous, data, carried, added: stored, now });
        });
      } catch (error) {
        await removeQuietly(files, stored.map((s) => s.key));
        throw error;
      }
      return reply.status(200).send(await viewOf(db, before));
    },

    // REQ-F-054, REQ-F-057, REQ-F-058: права перевіряються для кожного запиту, зокрема за прямою адресою
    async getMedicalAttachment(request, reply) {
      const { recordId, versionId, attachmentId } = request.params as { recordId: string; versionId: string; attachmentId: string };
      const record = await findRecord(db, recordId);
      authorizeMedicalAccess(request.actor, await findPetForAccess(db, record.pet_id));
      if (!isUuid(versionId) || !isUuid(attachmentId)) throw notFound();
      const attachment = await db
        .selectFrom('medical_version_attachment as link')
        .innerJoin('medical_record_version as version', 'version.id', 'link.version_id')
        .innerJoin('medical_attachment as file', 'file.id', 'link.attachment_id')
        .select(['file.id', 'file.storage_key', 'file.content_type'])
        .where('version.id', '=', versionId)
        .where('version.record_id', '=', record.id)
        .where('file.id', '=', attachmentId)
        .where('file.record_id', '=', record.id)
        .executeTakeFirst();
      if (!attachment) throw notFound();
      const data = await files.get(attachment.storage_key);
      if (!data || data.length > MAX_FILE_BYTES) throw notFound();
      return reply
        .status(200)
        .header('content-type', attachment.content_type)
        // Ім’я для завантаження генерується сервером: ім’я від користувача не зберігається.
        .header('content-disposition', `attachment; filename="attachment-${attachment.id}.${EXTENSIONS[attachment.content_type]}"`)
        .header('cache-control', 'private, no-store')
        .header('x-content-type-options', 'nosniff')
        .send(data);
    },
  };
}
