import { sql } from 'kysely';
import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { testDb } from './db.ts';
import { bearer } from './staff.ts';

/** Допоміжні дії з медичними записами й вкладеннями через публічний API (F05). */
type Payload = Record<string, unknown>;

export const MAX_FILE_BYTES = 10_000_000;

export interface Upload {
  filename: string;
  contentType: string;
  data: Buffer;
}

const SIGNATURES = {
  pdf: { head: Buffer.from('%PDF-1.7\n'), contentType: 'application/pdf', ext: 'pdf' },
  jpeg: { head: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), contentType: 'image/jpeg', ext: 'jpg' },
  png: { head: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), contentType: 'image/png', ext: 'png' },
} as const;

export type FileKind = keyof typeof SIGNATURES;

/** Файл справжнього формату за сигнатурою; `fill` робить вміст відмінним, `size` — точний розмір у байтах. */
export function sampleFile(kind: FileKind, size = 512, fill = 7, name = `scan-${fill}`): Upload {
  const { head, contentType, ext } = SIGNATURES[kind];
  return { filename: `${name}.${ext}`, contentType, data: Buffer.concat([head, Buffer.alloc(size - head.length, fill)]) };
}

/** Файл іншого формату під виглядом дозволеного (перейменований на .pdf). */
export function disguisedFile(kind: 'gif' | 'zip' | 'text'): Upload {
  const data = { gif: Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), zip: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), text: Buffer.from('просто текст, не PDF') }[kind];
  return { filename: 'result.pdf', contentType: 'application/pdf', data: Buffer.concat([data, Buffer.alloc(64, 1)]) };
}

interface Field {
  name: string;
  value: string;
  contentType?: string;
}

/** multipart/form-data: JSON-частина `record`, повторювані `files` і `removeAttachmentIds`. */
export function multipart(record: unknown, files: Upload[] = [], removeAttachmentIds: string[] = [], rawRecord?: string) {
  const boundary = '----vetclinic-test-boundary-7f3a';
  const chunks: Buffer[] = [];
  const field = ({ name, value, contentType }: Field) =>
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n${contentType ? `Content-Type: ${contentType}\r\n` : ''}\r\n${value}\r\n`, 'utf8'));
  if (record !== undefined) field({ name: 'record', value: rawRecord ?? JSON.stringify(record), contentType: 'application/json' });
  for (const id of removeAttachmentIds) field({ name: 'removeAttachmentIds', value: id });
  for (const file of files) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`, 'utf8'), file.data, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

const send = (t: TestApp, method: 'GET' | 'POST' | 'DELETE', url: string, token?: string, payload?: Payload) =>
  t.app.inject({ method, url, ...(token ? { headers: bearer(token) } : {}), ...(payload ? { payload } : {}) });

const sendMultipart = (t: TestApp, method: 'POST' | 'PATCH', url: string, token: string | undefined, body: ReturnType<typeof multipart>) =>
  t.app.inject({
    method,
    url,
    headers: { ...(token ? bearer(token) : {}), 'content-type': body.contentType },
    payload: body.payload,
  });

export const createAppointmentRecord = (t: TestApp, token: string | undefined, appointmentId: string, payload: Payload) =>
  send(t, 'POST', `/appointments/${appointmentId}/medical-records`, token, payload);
export const createPetRecord = (t: TestApp, token: string | undefined, petId: string, payload: Payload) => send(t, 'POST', `/pets/${petId}/medical-records`, token, payload);
export const createRecordWithFiles = (t: TestApp, token: string | undefined, petId: string, record: unknown, files: Upload[] = [], rawRecord?: string) =>
  sendMultipart(t, 'POST', `/pets/${petId}/medical-records/with-attachments`, token, multipart(record, files, [], rawRecord));
export const listRecords = (t: TestApp, token: string | undefined, petId: string) => send(t, 'GET', `/pets/${petId}/medical-records`, token);
export const getRecord = (t: TestApp, token: string | undefined, recordId: string) => send(t, 'GET', `/medical-records/${recordId}`, token);
export const deleteRecord = (t: TestApp, token: string | undefined, recordId: string) => send(t, 'DELETE', `/medical-records/${recordId}`, token);
export const reviseRecord = (t: TestApp, token: string | undefined, recordId: string, record: Payload, files: Upload[] = [], removeAttachmentIds: string[] = []) =>
  sendMultipart(t, 'PATCH', `/medical-records/${recordId}`, token, multipart(record, files, removeAttachmentIds));
export const getAttachment = (t: TestApp, token: string | undefined, recordId: string, versionId: string, attachmentId: string) =>
  send(t, 'GET', `/medical-records/${recordId}/versions/${versionId}/attachments/${attachmentId}`, token);

export const DESCRIPTION = { reasonForVisit: 'Вялість і відмова від корму', examinationResults: 'Температура 39,2; живіт м’який' };
export const ANALYSIS = { recordType: 'аналіз', name: 'Загальний аналіз крові', performedDate: '2026-12-10' };

/** Опис огляду прийому; повертає запис. */
export async function seedDescription(t: TestApp, vetToken: string, appointmentId: string, extra: Payload = {}) {
  const res = await createAppointmentRecord(t, vetToken, appointmentId, { ...DESCRIPTION, ...extra });
  expect(res.statusCode, `createAppointmentMedicalRecord: ${res.body}`).toBe(201);
  return res.json() as { id: string; versions: { versionId: string; attachmentIds?: string[] }[] };
}

/** Результат аналізу без прийому; повертає запис. */
export async function seedAnalysis(t: TestApp, vetToken: string, petId: string, extra: Payload = {}) {
  const res = await createPetRecord(t, vetToken, petId, { ...ANALYSIS, ...extra });
  expect(res.statusCode, `createPetMedicalRecord: ${res.body}`).toBe(201);
  return res.json() as { id: string; versions: { versionId: string; attachmentIds?: string[] }[] };
}

/** Запис результату з вкладеннями; повертає запис із версіями. */
export async function seedWithFiles(t: TestApp, vetToken: string, petId: string, files: Upload[], record: Payload = ANALYSIS) {
  const res = await createRecordWithFiles(t, vetToken, petId, record, files);
  expect(res.statusCode, `createMedicalRecordWithAttachments: ${res.body}`).toBe(201);
  return res.json() as { id: string; versions: { versionId: string; attachmentIds: string[] }[] };
}

/** Статус «Проведений» без F08: пряме заповнення стану для перевірки правил REQ-F-059–060. */
export async function markConducted(appointmentId: string): Promise<void> {
  await sql`UPDATE appointment SET status = 'Проведений' WHERE id = ${appointmentId}`.execute(testDb());
}
