import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  confirmRegistration,
  createClientProfile,
  createInvitation,
  createInvitedClient,
  createPendingClient,
  getProfile,
  loginClient,
  patchProfile,
  registerClient,
  requestRegistrationCode,
  setPasswordFromInvitation,
  startClientSession,
  type ClientUser,
} from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { bearer, createActiveStaff, seedAdministrator, startSession, type StaffUser } from '../support/staff.ts';
import { storedText } from '../support/storage.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';

// Пакет F02 (#9), тести T01 (#4): запрошення, вхід, сеанси, редагування й видалення профілю.
describe('F02 доступ клієнта та профіль', () => {
  let t: TestApp;
  let admin: StaffUser;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-004 профіль і запрошення від адміністратора', () => {
    it('AC-F-004 / BDD-004: за чинним посиланням клієнт сам установлює пароль до наявного профілю', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      const invitation = await createInvitation(t, admin.token, id);
      expect(invitation.statusCode).toBe(201);
      assertContractResponse('createClientInvitation', invitation);
      expect(new Date(invitation.json().expiresAt).toISOString()).toBe('2026-12-22T08:00:00.000Z');
      const set = await setPasswordFromInvitation(t, invitation.json().token);
      expect(set.statusCode).toBe(204);
      assertContractResponse('setClientPasswordFromInvitation', set);
      const token = await startClientSession(t, PHONE);
      const current = await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(token) });
      expect(current.json()).toMatchObject({ userId: id, role: 'client' });
    });

    it('AC-F-004 / BDD-004: повторне використання посилання відхиляється', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      const token = (await createInvitation(t, admin.token, id)).json().token as string;
      expect((await setPasswordFromInvitation(t, token)).statusCode).toBe(204);
      const again = await setPasswordFromInvitation(t, token, 'інший довгий пароль клієнта');
      expect(again.statusCode).toBe(410);
      expect(again.json().code).toBe('link_invalid');
      assertContractResponse('setClientPasswordFromInvitation', again);
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
    });

    it('AC-F-004 / BDD-004: посилання чинне до 24 годин; прострочення не видаляє профіль', async () => {
      const early = (await createInvitation(t, admin.token, await createPendingClient(t, admin.token, PHONE))).json().token as string;
      const lateId = await createPendingClient(t, admin.token, OTHER_PHONE);
      const late = (await createInvitation(t, admin.token, lateId)).json().token as string;
      t.clock.set('2026-12-22T07:59:59Z');
      expect((await setPasswordFromInvitation(t, early)).statusCode).toBe(204);
      t.clock.set('2026-12-22T08:00:00Z');
      expect((await setPasswordFromInvitation(t, late)).statusCode).toBe(410);
      // Сеанс адміністратора за добу завершився (REQ-NF-012): потрібен новий вхід.
      const adminToken = await startSession(t, admin.login, admin.password);
      expect((await getProfile(t, adminToken, lateId)).statusCode).toBe(200);
    });

    it('AC-F-004 / BDD-004: нове посилання робить старе непридатним', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      const old = (await createInvitation(t, admin.token, id)).json().token as string;
      const fresh = (await createInvitation(t, admin.token, id)).json().token as string;
      expect((await setPasswordFromInvitation(t, old)).statusCode).toBe(410);
      expect((await setPasswordFromInvitation(t, fresh)).statusCode).toBe(204);
    });

    it('AC-F-004: автоматичного надсилання запрошень немає', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      await createInvitation(t, admin.token, id);
      expect(t.sms.sent).toEqual([]);
    });

    it('AC-F-004: довільний токен відхиляється; пароль за правилами REQ-NF-010', async () => {
      expect((await setPasswordFromInvitation(t, 'no-such-invitation')).statusCode).toBe(410);
      const token = (await createInvitation(t, admin.token, await createPendingClient(t, admin.token, PHONE))).json().token as string;
      const short = await setPasswordFromInvitation(t, token, 'п'.repeat(14));
      expect(short.statusCode).toBe(400);
      assertContractResponse('setClientPasswordFromInvitation', short);
      expect((await setPasswordFromInvitation(t, token, 'п'.repeat(15))).statusCode).toBe(204);
    });

    it('AC-F-004: профілю з установленим паролем запрошення не видається (403); чинний пароль діє', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const res = await createInvitation(t, admin.token, client.id);
      expect(res.statusCode).toBe(403);
      assertContractResponse('createClientInvitation', res);
      expect(res.json().token).toBeUndefined();
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
    });

    it('AC-F-004: старе запрошення не змінює пароль, установлений після його видачі (410)', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      const invitation = (await createInvitation(t, admin.token, id)).json().token as string;
      // Пароль установлено особистим відновленням доступу (REQ-F-009); запрошення лишилося невикористаним.
      const recoveryPassword = 'пароль після особистого відновлення';
      const review = await t.app.inject({
        method: 'POST',
        url: '/auth/client-access-recoveries',
        headers: bearer(admin.token),
        payload: { clientId: id, result: 'positive' },
      });
      expect(review.statusCode, `recordClientAccessRecoveryReview: ${review.body}`).toBe(201);
      const { id: recoveryId, passwordLinkToken } = review.json() as { id: string; passwordLinkToken: string };
      const recovery = (path: string, payload: object) =>
        t.app.inject({ method: 'POST', url: `/client-access-recoveries/${recoveryId}/${path}`, payload: { passwordLinkToken, ...payload } });
      expect((await recovery('phone-code-requests', { newPhone: OTHER_PHONE })).statusCode).toBe(202);
      expect((await recovery('phone-confirmation', { newPhone: OTHER_PHONE, code: t.sms.lastCode(OTHER_PHONE) })).statusCode).toBe(200);
      expect((await recovery('completion', { newPassword: recoveryPassword })).statusCode).toBe(204);

      const reuse = await setPasswordFromInvitation(t, invitation, 'спроба замінити чинний пароль');
      expect(reuse.statusCode).toBe(410);
      expect(reuse.json().code).toBe('link_invalid');
      assertContractResponse('setClientPasswordFromInvitation', reuse);
      expect((await loginClient(t, OTHER_PHONE, recoveryPassword)).statusCode).toBe(200);
      expect((await loginClient(t, OTHER_PHONE, 'спроба замінити чинний пароль')).statusCode).toBe(401);
    });

    it('AC-F-004: ветеринар не створює профіль і посилання (403); неіснуючий профіль — 404', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const created = await createClientProfile(t, vet.token, { firstName: 'П', lastName: 'Ш', phone: PHONE });
      expect(created.statusCode).toBe(403);
      assertContractResponse('createClientProfile', created);
      const id = await createPendingClient(t, admin.token, PHONE);
      expect((await createInvitation(t, vet.token, id)).statusCode).toBe(403);
      const missing = await createInvitation(t, admin.token, '00000000-0000-4000-8000-000000000000');
      expect(missing.statusCode).toBe(404);
      assertContractResponse('createClientInvitation', missing);
    });
  });

  describe('REQ-F-005 вхід клієнта', () => {
    it('AC-F-005: правильні телефон і пароль відкривають доступ без SMS-коду', async () => {
      await createInvitedClient(t, admin.token, PHONE);
      t.sms.reset();
      const res = await loginClient(t, PHONE);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ accessToken: expect.any(String), tokenType: 'Bearer' });
      assertContractResponse('createClientSession', res);
      expect(t.sms.sent).toEqual([]);
    });

    it('AC-F-005: номер приймається в ненормалізованому записі', async () => {
      await createInvitedClient(t, admin.token, PHONE);
      expect((await loginClient(t, '+380 (67) 123-45-67')).statusCode).toBe(200);
    });

    it('AC-F-005: неправильний пароль, неіснуючий номер і профіль без пароля не надають доступу однаково', async () => {
      await createInvitedClient(t, admin.token, PHONE);
      await createPendingClient(t, admin.token, OTHER_PHONE);
      const wrong = await loginClient(t, PHONE, 'неправильний пароль клієнта');
      const unknown = await loginClient(t, '+380931234567');
      const pending = await loginClient(t, OTHER_PHONE);
      expect([wrong.statusCode, unknown.statusCode, pending.statusCode]).toEqual([401, 401, 401]);
      assertContractResponse('createClientSession', wrong);
      expect(unknown.body).toBe(wrong.body);
      expect(pending.body).toBe(wrong.body);
    });
  });

  describe('REQ-NF-011 захист входу клієнта', () => {
    const wrongPassword = 'неправильний пароль клієнта';

    it('AC-NF-011 / BDD-005: після 5 помилок правильний пароль не діє 15 хвилин; після — діє', async () => {
      await createInvitedClient(t, admin.token, PHONE);
      for (let i = 0; i < 5; i += 1) expect((await loginClient(t, PHONE, wrongPassword)).statusCode).toBe(401);
      const locked = await loginClient(t, PHONE);
      expect(locked.statusCode).toBe(429);
      assertContractResponse('createClientSession', locked);
      t.clock.set('2026-12-21T08:10:00Z');
      expect((await loginClient(t, '+380 67 123 45 67', wrongPassword)).statusCode).toBe(429);
      t.clock.set('2026-12-21T08:15:00Z');
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
    });

    it('AC-NF-011 / BDD-005: повідомлення не розкриває існування номера; успішний вхід обнуляє лічильник', async () => {
      await createInvitedClient(t, admin.token, PHONE);
      for (let i = 0; i < 4; i += 1) await loginClient(t, PHONE, wrongPassword);
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
      for (let i = 0; i < 5; i += 1) {
        await loginClient(t, PHONE, wrongPassword);
        await loginClient(t, '+380931234567', wrongPassword);
      }
      const existing = await loginClient(t, PHONE, wrongPassword);
      const unknown = await loginClient(t, '+380931234567', wrongPassword);
      expect(existing.statusCode).toBe(429);
      expect(unknown.body).toBe(existing.body);
    });
  });

  describe('REQ-F-075, REQ-NF-012 сеанс клієнта', () => {
    it('AC-F-075: поточний сеанс клієнта — ідентифікатор, роль і строк бездіяльності 24 години', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const res = await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(client.token) });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ userId: client.id, role: 'client', idleTimeoutMinutes: 1440 });
      assertContractResponse('getCurrentSession', res);
    });

    it('AC-F-075: вихід завершує лише поточний сеанс клієнта', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const other = await startClientSession(t, PHONE);
      const res = await t.app.inject({ method: 'DELETE', url: '/auth/sessions/current', headers: bearer(client.token) });
      expect(res.statusCode).toBe(204);
      expect((await getProfile(t, client.token, client.id)).statusCode).toBe(401);
      expect((await getProfile(t, other, client.id)).statusCode).toBe(200);
    });

    it('AC-NF-012: сеанс клієнта завершується після 24 годин без запитів; запит продовжує строк', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      t.clock.set('2026-12-22T07:59:59Z');
      expect((await getProfile(t, client.token, client.id)).statusCode).toBe(200);
      t.clock.set('2026-12-23T07:59:58Z');
      expect((await getProfile(t, client.token, client.id)).statusCode).toBe(200);
      t.clock.set('2026-12-24T07:59:58Z');
      expect((await getProfile(t, client.token, client.id)).statusCode).toBe(401);
    });
  });

  describe('REQ-F-018 клієнтський доступ окремий від робочого', () => {
    it('AC-F-018 / BDD-009: ветеринар має окремі робочий і клієнтський входи з різними ролями', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const asClient = await createInvitedClient(t, admin.token, PHONE);
      const staffSession = await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(vet.token) });
      const clientSession = await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(asClient.token) });
      expect(staffSession.json().role).toBe('veterinarian');
      expect(clientSession.json().role).toBe('client');
      expect(clientSession.json().userId).not.toBe(staffSession.json().userId);
    });

    it('AC-F-018: клієнтський токен не надає робочих дій (403)', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const list = await t.app.inject({ method: 'GET', url: '/staff-accounts', headers: bearer(client.token) });
      expect(list.statusCode).toBe(403);
      assertContractResponse('listStaffAccounts', list);
      const create = await createClientProfile(t, client.token, { firstName: 'П', lastName: 'Ш', phone: OTHER_PHONE });
      expect(create.statusCode).toBe(403);
    });

    it('AC-F-018: робочий токен не виконує клієнтських дій (403)', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/auth/client-phone-changes/code-requests',
        headers: bearer(admin.token),
        payload: { newPhone: OTHER_PHONE },
      });
      expect(res.statusCode).toBe(403);
      assertContractResponse('requestClientPhoneChangeCode', res);
      expect(t.sms.sent).toEqual([]);
    });
  });

  describe('REQ-F-011 редагування профілю клієнта', () => {
    let client: ClientUser;
    beforeEach(async () => {
      client = await createInvitedClient(t, admin.token, PHONE);
    });

    it('AC-F-011: клієнт змінює власні ім’я, прізвище й пошту без підтвердження', async () => {
      const res = await patchProfile(t, client.token, client.id, { firstName: 'Ганна', lastName: 'Мельник', email: 'hanna@example.com' });
      expect(res.statusCode).toBe(200);
      assertContractResponse('updateClientProfile', res);
      expect((await getProfile(t, client.token, client.id)).json()).toMatchObject({
        firstName: 'Ганна',
        lastName: 'Мельник',
        email: 'hanna@example.com',
        phone: PHONE,
      });
    });

    it('AC-F-011: пошту можна прибрати', async () => {
      await patchProfile(t, client.token, client.id, { email: 'hanna@example.com' });
      const res = await patchProfile(t, client.token, client.id, { email: null });
      expect(res.statusCode).toBe(200);
      expect(res.json().email ?? null).toBeNull();
    });

    it('AC-F-011: адміністратор виправляє поля на прохання клієнта', async () => {
      const res = await patchProfile(t, admin.token, client.id, { lastName: 'Шевчук' });
      expect(res.statusCode).toBe(200);
      expect(res.json().lastName).toBe('Шевчук');
    });

    it('AC-F-011: запит ветеринара відхиляється (403), профіль не змінюється', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await patchProfile(t, vet.token, client.id, { firstName: 'Змінено' });
      expect(res.statusCode).toBe(403);
      assertContractResponse('updateClientProfile', res);
      expect((await getProfile(t, admin.token, client.id)).json().firstName).toBe('Петро');
    });

    it('AC-F-011: редагування не змінює телефон в обхід SMS-перевірки', async () => {
      const res = await patchProfile(t, client.token, client.id, { phone: OTHER_PHONE });
      expect(res.statusCode).toBe(400);
      assertContractResponse('updateClientProfile', res);
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
      expect((await loginClient(t, OTHER_PHONE)).statusCode).toBe(401);
    });

    it('AC-F-011: порожня зміна й порожнє ім’я відхиляються', async () => {
      expect((await patchProfile(t, client.token, client.id, {})).statusCode).toBe(400);
      expect((await patchProfile(t, client.token, client.id, { firstName: '' })).statusCode).toBe(400);
    });

    it('AC-F-011: клієнт не змінює чужий профіль (403)', async () => {
      const other = await createInvitedClient(t, admin.token, OTHER_PHONE);
      const res = await patchProfile(t, client.token, other.id, { firstName: 'Чуже' });
      expect(res.statusCode).toBe(403);
      expect((await getProfile(t, admin.token, other.id)).json().firstName).toBe('Петро');
    });
  });

  describe('REQ-NF-015 доступ до профілю', () => {
    it('AC-NF-015: клієнт бачить власний профіль, чужий — 403', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const other = await createInvitedClient(t, admin.token, OTHER_PHONE);
      const own = await getProfile(t, client.token, client.id);
      expect(own.statusCode).toBe(200);
      assertContractResponse('getClientProfile', own);
      const foreign = await getProfile(t, client.token, other.id);
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('getClientProfile', foreign);
    });

    it('AC-NF-015: адміністратор і ветеринар відкривають профіль; неіснуючий — 404; без токена — 401', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      expect((await getProfile(t, admin.token, id)).statusCode).toBe(200);
      expect((await getProfile(t, vet.token, id)).statusCode).toBe(200);
      const missing = await getProfile(t, admin.token, '00000000-0000-4000-8000-000000000000');
      expect(missing.statusCode).toBe(404);
      assertContractResponse('getClientProfile', missing);
      expect((await t.app.inject({ method: 'GET', url: `/clients/${id}` })).statusCode).toBe(401);
    });
  });

  describe('REQ-F-076, REQ-F-086 видалення помилково створеного профілю', () => {
    const remove = (id: string, token: string, reason?: string) =>
      t.app.inject({
        method: 'DELETE',
        url: `/clients/${id}${reason === undefined ? '' : `?reason=${encodeURIComponent(reason)}`}`,
        headers: bearer(token),
      });
    const trail = async () => (await sql<Record<string, unknown>>`SELECT * FROM deletion_trail`.execute(testDb())).rows;

    it('AC-F-076 / BDD-053: профіль із чужим номером видаляється; власник номера реєструється; посилання недійсне', async () => {
      const id = await createPendingClient(t, admin.token, PHONE, { firstName: 'Помилковий', lastName: 'Запис' });
      const invitation = (await createInvitation(t, admin.token, id)).json().token as string;
      const res = await remove(id, admin.token, 'Чужий номер');
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteClientProfile', res);
      expect((await getProfile(t, admin.token, id)).statusCode).toBe(404);
      expect((await setPasswordFromInvitation(t, invitation)).statusCode).toBe(410);
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(202);
      expect((await confirmRegistration(t, PHONE, t.sms.lastCode(PHONE))).statusCode).toBe(201);
    });

    it('AC-F-086 / BDD-053: слід видалення містить тип, ідентифікатор, автора, час і причину без імені й телефону', async () => {
      const id = await createPendingClient(t, admin.token, PHONE, { firstName: 'Помилковий', lastName: 'Запис' });
      await remove(id, admin.token, 'Чужий номер');
      const rows = await trail();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ object_type: 'client_profile', object_id: id, author_id: admin.id, reason: 'Чужий номер' });
      expect(new Date(rows[0]?.['deleted_at'] as string).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      const text = JSON.stringify(rows);
      for (const value of ['Помилковий', 'Запис', PHONE, '671234567']) expect(text).not.toContain(value);
    });

    it('AC-F-076: профіль зі встановленим паролем не видаляється (409 з переліком перешкод)', async () => {
      const client = await createInvitedClient(t, admin.token, PHONE);
      const res = await remove(client.id, admin.token, 'Помилка');
      expect(res.statusCode).toBe(409);
      expect(res.json().details.blockingRelations).toContain('password');
      assertContractResponse('deleteClientProfile', res);
      expect((await getProfile(t, client.token, client.id)).statusCode).toBe(200);
      expect(await trail()).toEqual([]);
    });

    it('AC-F-076: без причини — 400; ветеринар і клієнт — 403; неіснуючий профіль — 404', async () => {
      const id = await createPendingClient(t, admin.token, PHONE);
      expect((await remove(id, admin.token)).statusCode).toBe(400);
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      expect((await remove(id, vet.token, 'Помилка')).statusCode).toBe(403);
      const client = await registerClient(t, OTHER_PHONE);
      const byClient = await remove(id, client.token, 'Помилка');
      expect(byClient.statusCode).toBe(403);
      assertContractResponse('deleteClientProfile', byClient);
      const missing = await remove('00000000-0000-4000-8000-000000000000', admin.token, 'Помилка');
      expect(missing.statusCode).toBe(404);
      expect((await getProfile(t, admin.token, id)).statusCode).toBe(200);
    });
  });

  it('AC-NF-014: пароль клієнта зберігається лише як хеш Argon2id', async () => {
    await createInvitedClient(t, admin.token, PHONE, 'контрольний пароль клієнта для сховища');
    const stored = await storedText();
    expect(stored).not.toContain('контрольний пароль клієнта для сховища');
    expect(stored).toMatch(/\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});
