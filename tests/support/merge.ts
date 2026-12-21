import { sql } from 'kysely';
import { expect } from 'vitest';
import { at, cancel, newKey, seedAppointment, seedSchedule } from './appointments.ts';
import type { TestApp } from './app.ts';
import { clinicalOn, createReferral, homeOn, listPetRecommendations, listReferrals, seedRecommendation, seedReferral, waitingList, type RecommendationView } from './care.ts';
import { createInvitedClient, createPendingClient, type ClientUser } from './clients.ts';
import { testDb } from './db.ts';
import { seedEvent } from './events.ts';
import { listRecords, seedAnalysis } from './medical.ts';
import { seedConfirmedPet } from './pets.ts';
import { bearer, createActiveStaff, seedAdministrator, type StaffUser } from './staff.ts';

/** Допоміжні дії F11 (ADD-003, об’єднання профілів клієнта) через публічний API й читання БД. */
export const D = '2026-09-28';
export const REASON = 'Одна людина, два профілі';
export const DUP_PHONE = '+380501112233';
export const KEPT_PHONE = '+380671234567';

type Payload = Record<string, unknown>;

const send = (t: TestApp, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, token?: string, payload?: Payload) =>
  t.app.inject({ method, url, ...(token ? { headers: bearer(token) } : {}), ...(payload ? { payload } : {}) });

export const previewMerge = (t: TestApp, token: string | undefined, keptId: string, duplicateId?: string) =>
  send(t, 'GET', `/clients/${keptId}/merge-preview${duplicateId === undefined ? '' : `?duplicateClientId=${duplicateId}`}`, token);

export const mergeBody = (duplicateClientId: string, previewDigest: string, over: Payload = {}): Payload => ({
  duplicateClientId,
  reason: REASON,
  documentCheckResult: 'positive',
  confirmIrreversible: true,
  previewDigest,
  idempotencyKey: newKey(),
  ...over,
});

export const mergeProfiles = (t: TestApp, token: string | undefined, keptId: string, body: Payload) => send(t, 'POST', `/clients/${keptId}/merges`, token, body);

/** Перегляд наслідків, потім об’єднання з його відбитком. */
export async function previewThenMerge(t: TestApp, token: string, keptId: string, duplicateId: string, over: Payload = {}) {
  const preview = await previewMerge(t, token, keptId, duplicateId);
  expect(preview.statusCode, `previewClientMerge: ${preview.body}`).toBe(200);
  const res = await mergeProfiles(t, token, keptId, mergeBody(duplicateId, digestOf(preview), over));
  return { preview, res };
}

export interface MergeWorld {
  admin: StaffUser;
  vet: StaffUser;
  kept: ClientUser;
  dup: ClientUser;
  keptPet: string;
  dupPet: string;
  deadPet: string;
  keptAppt: string;
  dupAppt: string;
  cancelledAppt: string;
  linkedRec: RecommendationView;
  waitingRec: RecommendationView;
  analysisId: string;
  referralId: string;
}

/**
 * Два профілі однієї людини. Залишуваний: Бобик, один прийом. Дубль: Мурка (прийом за рекомендацією, скасований прийом,
 * друга рекомендація у списку очікування, аналіз, направлення, домашня рекомендація) і померлий Рекс.
 */
export async function seedMergeWorld(t: TestApp): Promise<MergeWorld> {
  t.clock.set('2026-09-20T08:00:00Z');
  t.sms.reset();
  const admin = await seedAdministrator(t);
  const vet = await createActiveStaff(t, admin.token, 'vet.one', 'veterinarian');
  const kept = await createInvitedClient(t, admin.token, KEPT_PHONE);
  const dup = await createInvitedClient(t, admin.token, DUP_PHONE);
  await seedSchedule(t, admin.token, vet.id, D);
  const keptPet = await seedConfirmedPet(t, admin.token, kept.id, { name: 'Бобик', species: 'собака' });
  const dupPet = await seedConfirmedPet(t, admin.token, dup.id, { name: 'Мурка' });
  const deadPet = await seedConfirmedPet(t, admin.token, dup.id, { name: 'Рекс', species: 'собака' });
  await seedEvent(t, 'death', admin.token, deadPet, { eventDate: '2026-09-10' });
  const linkedRec = await seedRecommendation(t, vet.token, clinicalOn(dupPet, '2026-10-08'));
  const waitingRec = await seedRecommendation(t, vet.token, clinicalOn(dupPet, '2026-10-20'));
  await seedRecommendation(t, vet.token, homeOn(dupPet, '2026-10-01'));
  const keptAppt = await seedAppointment(t, admin.token, { clientId: kept.id, petId: keptPet, veterinarianId: vet.id, startsAt: at(D, '09:00') });
  const dupAppt = await seedAppointment(t, admin.token, {
    clientId: dup.id,
    petId: dupPet,
    veterinarianId: vet.id,
    startsAt: at(D, '10:00'),
    extra: { recommendationId: linkedRec.id },
  });
  const cancelledAppt = await seedAppointment(t, admin.token, { clientId: dup.id, petId: dupPet, veterinarianId: vet.id, startsAt: at(D, '11:00') });
  expect((await cancel(t, admin.token, cancelledAppt)).statusCode).toBe(200);
  const analysisId = (await seedAnalysis(t, vet.token, dupPet)).id;
  const referralId = (await seedReferral(t, vet.token, dupPet)).id;
  return { admin, vet, kept, dup, keptPet, dupPet, deadPet, keptAppt, dupAppt, cancelledAppt, linkedRec, waitingRec, analysisId, referralId };
}

/** Знімок медичної й організаційної частини тварин: усе, що не повинно змінитися після об’єднання. */
export async function careSnapshot(t: TestApp, w: MergeWorld, petIds: string[]) {
  const out: Record<string, unknown> = {};
  for (const petId of petIds) {
    out[petId] = {
      records: (await listRecords(t, w.vet.token, petId)).json(),
      recommendations: (await listPetRecommendations(t, w.vet.token, petId)).json(),
      referrals: (await listReferrals(t, w.vet.token, petId)).json(),
    };
  }
  return out;
}

/** Рядки списку очікування без контактних даних власника (вони змінюються разом із власником). */
export async function waitingRows(t: TestApp, token: string) {
  const items = (await waitingList(t, token)).json().items as Record<string, unknown>[];
  return items.map(({ clientName: _n, contact: _c, ...rest }) => rest).sort((a, b) => String(a.recommendationId).localeCompare(String(b.recommendationId)));
}

/** Таблиці сліду об’єднання (назва містить `merge`) і їхні рядки як текст JSON. */
export async function mergeTables(): Promise<string[]> {
  const res = await sql<{ table_name: string }>`
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name ILIKE '%merge%' ORDER BY 1`.execute(testDb());
  return res.rows.map((r) => r.table_name);
}

export async function mergeTrailRows(): Promise<{ table: string; row: string }[]> {
  const out: { table: string; row: string }[] = [];
  for (const table of await mergeTables()) {
    const rows = await sql<{ row: string }>`SELECT row_to_json(x)::text AS row FROM ${sql.table(table)} x`.execute(testDb());
    for (const r of rows.rows) out.push({ table, row: r.row });
  }
  return out;
}

/** Слід, що вимагається AC-F-089: хоча б одна таблиця «merge» існує. */
export async function expectTrailTablesExist(): Promise<string[]> {
  const tables = await mergeTables();
  expect(tables, 'очікується слід об’єднання в таблицях, назва яких містить merge').not.toEqual([]);
  return tables;
}

export const newPendingPair = async (t: TestApp, adminToken: string, phones: [string, string], names: [string, string] = ['Олег', 'Ігор']) => {
  const a = await createPendingClient(t, adminToken, phones[0], { firstName: names[0], lastName: 'Рибалко' });
  const b = await createPendingClient(t, adminToken, phones[1], { firstName: names[1], lastName: 'Рибалко' });
  return { a, b };
};

export { createInvitedClient, createReferral };

/** Відбиток із відповіді перегляду; якщо перегляд недоступний, підставляється значення, що не збігається з жодним станом. */
export const digestOf = (preview: { json(): any }): string => (preview.json().previewDigest as string | undefined) ?? 'відбиток-відсутній';
