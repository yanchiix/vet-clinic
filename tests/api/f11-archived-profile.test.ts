import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, book, newKey } from '../support/appointments.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  confirmPasswordReset,
  createInvitation,
  createPendingClient,
  getProfile,
  loginClient,
  patchProfile,
  requestPasswordReset,
  requestRegistrationCode,
  setPasswordFromInvitation,
} from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { listRecords } from '../support/medical.ts';
import { createPetAsStaff, searchClients } from '../support/pets.ts';
import {
  D,
  DUP_PHONE,
  KEPT_PHONE,
  expectTrailTablesExist,
  mergeBody,
  mergeProfiles,
  mergeTrailRows,
  mergeTables,
  previewMerge,
  previewThenMerge,
  seedMergeWorld,
  REASON,
  type MergeWorld,
  digestOf,
} from '../support/merge.ts';
import { bearer } from '../support/staff.ts';

const NEW_PASSWORD = 'новий пароль клієнта 2027';

// Пакет F11 (#28), ADD-003: REQ-F-089 архівний профіль і слід об’єднання.
describe('F11 REQ-F-089 архівний профіль і слід', () => {
  let t: TestApp;
  let w: MergeWorld;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    w = await seedMergeWorld(t);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  const merged = async () => {
    const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
    expect(res.statusCode, res.body).toBe(200);
  };

  describe('вхід і секрети архівного профілю', () => {
    it('AC-F-089 / BDD-071: вхід за номером і паролем дубля відхиляється як невірні облікові дані; його токен — 401', async () => {
      const wrong = await loginClient(t, KEPT_PHONE, 'неправильний пароль');
      await merged();
      const login = await loginClient(t, DUP_PHONE, w.dup.password);
      expect(login.statusCode).toBe(401);
      expect(login.json()).toEqual(wrong.json());
      const session = await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(w.dup.token) });
      expect(session.statusCode).toBe(401);
      expect((await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(w.kept.token) })).statusCode).toBe(200);
    });

    it('AC-F-089: одноразове посилання й SMS-код дубля недійсні після об’єднання', async () => {
      const pendingDup = await createPendingClient(t, w.admin.token, '+380931112244', { firstName: 'Ярослав', lastName: 'Гуменюк' });
      const link = (await createInvitation(t, w.admin.token, pendingDup)).json().token as string;
      expect((await requestPasswordReset(t, DUP_PHONE)).statusCode).toBeLessThan(300);
      const code = t.sms.lastCode(DUP_PHONE);
      const pre = await previewMerge(t, w.admin.token, w.kept.id, pendingDup);
      const res = await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(pendingDup, digestOf(pre)));
      expect(res.statusCode, res.body).toBe(200);
      const used = await setPasswordFromInvitation(t, link, NEW_PASSWORD);
      expect(used.statusCode).toBeGreaterThanOrEqual(400);
      await merged();
      const reset = await confirmPasswordReset(t, DUP_PHONE, code, NEW_PASSWORD);
      expect(reset.statusCode).toBeGreaterThanOrEqual(400);
      expect((await loginClient(t, DUP_PHONE, NEW_PASSWORD)).statusCode).toBe(401);
    });
  });

  describe('номер зарезервований, пошук', () => {
    it('AC-F-089 / BDD-071: реєстрація на номер дубля — 409 без розкриття даних; номер лишається за архівним профілем', async () => {
      await merged();
      const reg = await requestRegistrationCode(t, DUP_PHONE, { firstName: 'Хтось', lastName: 'Інший' });
      expect(reg.statusCode).toBe(409);
      for (const secret of [w.dup.id, w.kept.id, 'Петро', 'Шевченко']) expect(reg.body).not.toContain(secret);
    });

    it('AC-F-089: адміністратор у пошуку за повним номером бачить архівний профіль із mergedInto', async () => {
      await merged();
      const res = await searchClients(t, w.admin.token, `phone=${encodeURIComponent(DUP_PHONE)}`);
      expect(res.statusCode).toBe(200);
      assertContractResponse('searchClients', res);
      expect(res.json().items).toEqual([expect.objectContaining({ id: w.dup.id, phone: DUP_PHONE, mergedInto: w.kept.id })]);
    });

    it('AC-F-089: у пошуку за частиною імені архівного профілю немає; залишуваний профіль знаходиться без mergedInto', async () => {
      await merged();
      const byName = await searchClients(t, w.admin.token, `namePart=${encodeURIComponent('Шевченко')}`);
      const items = byName.json().items as { id: string; mergedInto?: string | null }[];
      expect(items.map((i) => i.id)).toEqual([w.kept.id]);
      expect(items[0]!.mergedInto ?? null).toBeNull();
    });

    it('AC-F-089 / BDD-075: ветеринар не знаходить архівний профіль ні за номером, ні за іменем; GET за id — 404', async () => {
      await merged();
      const byPhone = await searchClients(t, w.vet.token, `phone=${encodeURIComponent(DUP_PHONE)}`);
      expect(byPhone.statusCode).toBe(200);
      expect(byPhone.json().items).toEqual([]);
      const byName = await searchClients(t, w.vet.token, `namePart=${encodeURIComponent('Шевченко')}`);
      expect((byName.json().items as { id: string }[]).map((i) => i.id)).toEqual([w.kept.id]);
      const direct = await getProfile(t, w.vet.token, w.dup.id);
      expect(direct.statusCode).toBe(404);
      assertContractResponse('getClientProfile', direct);
    });

    it('AC-F-089 / BDD-075: ветеринар як і раніше читає медичну історію перенесених тварин', async () => {
      const before = (await listRecords(t, w.vet.token, w.dupPet)).json();
      await merged();
      const after = await listRecords(t, w.vet.token, w.dupPet);
      expect(after.statusCode).toBe(200);
      expect(after.json()).toEqual(before);
    });

    it('AC-F-089: адміністратор читає архівний профіль за id з mergedInto, без тварин; залишуваний — без mergedInto', async () => {
      await merged();
      const archived = await getProfile(t, w.admin.token, w.dup.id);
      expect(archived.statusCode).toBe(200);
      assertContractResponse('getClientProfile', archived);
      expect(archived.json()).toMatchObject({ id: w.dup.id, phone: DUP_PHONE, mergedInto: w.kept.id, pets: [] });
      expect((await getProfile(t, w.admin.token, w.kept.id)).json().mergedInto ?? null).toBeNull();
    });
  });

  describe('операції над архівним профілем', () => {
    it('AC-F-089: PATCH, DELETE (REQ-F-076), запрошення, нова картка й прийом для архівного профілю — 409', async () => {
      await merged();
      const patch = await patchProfile(t, w.admin.token, w.dup.id, { firstName: 'Інше' });
      expect(patch.statusCode, 'PATCH').toBe(409);
      const del = await t.app.inject({ method: 'DELETE', url: `/clients/${w.dup.id}?reason=${encodeURIComponent('помилка')}`, headers: bearer(w.admin.token) });
      expect(del.statusCode, 'DELETE').toBe(409);
      assertContractResponse('deleteClientProfile', del);
      const invite = await createInvitation(t, w.admin.token, w.dup.id);
      expect(invite.statusCode, 'invitation').toBe(409);
      const pet = await createPetAsStaff(t, w.admin.token, w.dup.id, { name: 'Нова' });
      expect(pet.statusCode, 'pet').toBe(409);
      const visit = await book(t, w.admin.token, { clientId: w.dup.id, petId: w.keptPet, veterinarianId: w.vet.id, startsAt: at(D, '15:00'), idempotencyKey: newKey() });
      expect(visit.statusCode, 'appointment').toBe(409);
    });
  });

  describe('слід об’єднання', () => {
    it('AC-F-089: містить ідентифікатори профілів, адміністратора, причину, результат перевірки й перенесені об’єкти; без імен, телефонів, пошти', async () => {
      await merged();
      const tables = await expectTrailTablesExist();
      const rows = await mergeTrailRows();
      const text = rows.map((r) => r.row).join('\n');
      for (const expected of [w.kept.id, w.dup.id, w.admin.id, REASON, 'positive', w.dupPet, w.deadPet, w.dupAppt, w.cancelledAppt]) {
        expect(text, String(expected)).toContain(expected);
      }
      for (const forbidden of [DUP_PHONE, KEPT_PHONE, 'Петро', 'Шевченко', w.dup.password]) expect(text, forbidden).not.toContain(forbidden);
      expect(text).not.toContain(w.keptPet);
      expect(text).not.toContain(w.keptAppt);
      expect(tables.length).toBeGreaterThan(0);
    });

    it('AC-F-089: слід не змінюється й не видаляється (перевірка на рівні БД)', async () => {
      await merged();
      const tables = await expectTrailTablesExist();
      for (const table of tables) {
        await expect(sql`DELETE FROM ${sql.table(table)}`.execute(testDb()), `DELETE ${table}`).rejects.toThrow();
        await expect(sql`UPDATE ${sql.table(table)} SET id = id`.execute(testDb()), `UPDATE ${table}`).rejects.toThrow();
      }
    });

    it('AC-F-089: після відмов (403, 400, 409 застарілий перегляд) слід не створюється', async () => {
      const before = await mergeTrailRows();
      const pre = await previewMerge(t, w.admin.token, w.kept.id, w.dup.id);
      const digest = digestOf(pre);
      expect((await mergeProfiles(t, w.vet.token, w.kept.id, mergeBody(w.dup.id, digest))).statusCode).toBe(403);
      expect((await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, digest, { reason: '' }))).statusCode).toBe(400);
      expect((await mergeProfiles(t, w.admin.token, w.kept.id, mergeBody(w.dup.id, 'хибний-відбиток'))).statusCode).toBe(409);
      expect(await mergeTrailRows()).toEqual(before);
    });

    it('AC-F-089 / REQ-NF-014: відповідь об’єднання не містить секретів і телефонів', async () => {
      const { res } = await previewThenMerge(t, w.admin.token, w.kept.id, w.dup.id);
      expect(res.statusCode, res.body).toBe(200);
      for (const forbidden of [DUP_PHONE, KEPT_PHONE, w.dup.password, w.dup.token]) expect(res.body).not.toContain(forbidden);
      expect(await mergeTables()).not.toEqual([]);
    });
  });
});
