import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  CLIENT_PASSWORD,
  changePhone,
  confirmPasswordReset,
  confirmRegistration,
  createClientProfile,
  createInvitedClient,
  getProfile,
  loginClient,
  requestPasswordReset,
  requestPhoneChangeCode,
  requestRegistrationCode,
  startClientSession,
  type ClientUser,
} from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { bearer, createActiveStaff, seedAdministrator, type StaffUser } from '../support/staff.ts';
import { storedText } from '../support/storage.ts';

const PHONE = '+380671234567';
const NEW_PHONE = '+380501112233';
const THIRD_PHONE = '+380931234567';
const NEW_PASSWORD = 'новий довгий пароль клієнта';
const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

// Пакет F02 (#9), тести T01 (#4): відновлення пароля, зміна номера, особисте відновлення доступу.
describe('F02 відновлення й зміна даних доступу клієнта', () => {
  let t: TestApp;
  let admin: StaffUser;
  let client: ClientUser;

  const current = (token: string) => t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(token) });

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z');
    t.sms.reset();
    admin = await seedAdministrator(t);
    client = await createInvitedClient(t, admin.token, PHONE);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-007, REQ-F-010 самостійне відновлення пароля', () => {
    it('AC-F-007 / BDD-006: після підтвердження коду пароль змінено, обидва сеанси завершено, старий пароль не діє', async () => {
      const second = await startClientSession(t, PHONE);
      const request = await requestPasswordReset(t, PHONE);
      expect(request.statusCode).toBe(202);
      assertContractResponse('requestClientPasswordReset', request);
      expect(request.json()).toEqual({ status: 'requested', retryAfterSeconds: 60 });
      const res = await confirmPasswordReset(t, PHONE, t.sms.lastCode(PHONE), NEW_PASSWORD);
      expect(res.statusCode).toBe(204);
      assertContractResponse('confirmClientPasswordReset', res);
      expect((await current(client.token)).statusCode).toBe(401);
      expect((await current(second)).statusCode).toBe(401);
      expect((await loginClient(t, PHONE, CLIENT_PASSWORD)).statusCode).toBe(401);
      expect((await loginClient(t, PHONE, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-007 / BDD-006: повторне використання коду не дозволяє ще однієї зміни', async () => {
      await requestPasswordReset(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      expect((await confirmPasswordReset(t, PHONE, code, NEW_PASSWORD)).statusCode).toBe(204);
      const again = await confirmPasswordReset(t, PHONE, code, 'ще один довгий пароль клієнта');
      expect(again.statusCode).toBe(410);
      assertContractResponse('confirmClientPasswordReset', again);
      expect((await loginClient(t, PHONE, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-007 / AC-F-010: без правильного чинного коду пароль і сеанси не змінюються', async () => {
      await requestPasswordReset(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      const wrong = await confirmPasswordReset(t, PHONE, wrongCode(code), NEW_PASSWORD);
      expect(wrong.statusCode).toBe(410);
      expect(wrong.json().code).toBe('code_invalid');
      t.clock.advance({ minutes: 5 });
      expect((await confirmPasswordReset(t, PHONE, code, NEW_PASSWORD)).statusCode).toBe(410);
      expect((await loginClient(t, PHONE, CLIENT_PASSWORD)).statusCode).toBe(200);
      expect((await current(client.token)).statusCode).toBe(200);
    });

    it('AC-F-007: недопустимий новий пароль відхиляється, а код лишається придатним', async () => {
      await requestPasswordReset(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      const short = await confirmPasswordReset(t, PHONE, code, 'п'.repeat(14));
      expect(short.statusCode).toBe(400);
      assertContractResponse('confirmClientPasswordReset', short);
      expect((await confirmPasswordReset(t, PHONE, code, NEW_PASSWORD)).statusCode).toBe(204);
    });

    it('AC-F-007: запит для незареєстрованого номера не розкриває наявність профілю й не надсилає SMS', async () => {
      const known = await requestPasswordReset(t, PHONE);
      const unknown = await requestPasswordReset(t, THIRD_PHONE);
      expect(unknown.statusCode).toBe(202);
      expect(unknown.body).toBe(known.body);
      expect(t.sms.countTo(THIRD_PHONE)).toBe(0);
    });

    it('AC-F-006: повтор коду відновлення раніше ніж через 60 секунд недоступний', async () => {
      await requestPasswordReset(t, PHONE);
      t.clock.set('2026-12-21T08:00:59Z');
      const early = await requestPasswordReset(t, PHONE);
      expect(early.statusCode).toBe(400);
      assertContractResponse('requestClientPasswordReset', early);
      expect(t.sms.countTo(PHONE)).toBe(1);
    });

    it('AC-F-073: відхилене надсилання коду відновлення не змінює доступ', async () => {
      t.sms.nextResult = { status: 'rejected' };
      const res = await requestPasswordReset(t, PHONE);
      expect(res.statusCode).toBe(502);
      expect(res.json().code).toBe('sms_unconfirmed');
      assertContractResponse('requestClientPasswordReset', res);
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
    });
  });

  describe('REQ-F-008, REQ-F-010 зміна номера клієнтом', () => {
    const change = (code: string, overrides: Partial<{ currentPassword: string; newPhone: string }> = {}) =>
      changePhone(t, client.token, { currentPassword: CLIENT_PASSWORD, newPhone: NEW_PHONE, code, ...overrides });

    it('AC-F-008 / BDD-007: до підтвердження діє старий номер; після — новий, старі сеанси завершено', async () => {
      const second = await startClientSession(t, PHONE);
      const request = await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      expect(request.statusCode).toBe(202);
      assertContractResponse('requestClientPhoneChangeCode', request);
      expect(t.sms.countTo(NEW_PHONE)).toBe(1);
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
      expect((await loginClient(t, NEW_PHONE)).statusCode).toBe(401);
      const res = await change(t.sms.lastCode(NEW_PHONE));
      expect(res.statusCode).toBe(204);
      assertContractResponse('changeClientPhone', res);
      expect((await current(client.token)).statusCode).toBe(401);
      expect((await current(second)).statusCode).toBe(401);
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
      const fresh = await startClientSession(t, NEW_PHONE);
      expect((await getProfile(t, fresh, client.id)).json().phone).toBe(NEW_PHONE);
    });

    it('AC-F-008: неправильний поточний пароль залишає старий номер', async () => {
      await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      const res = await change(t.sms.lastCode(NEW_PHONE), { currentPassword: 'неправильний поточний пароль' });
      expect(res.statusCode).toBe(403);
      assertContractResponse('changeClientPhone', res);
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
    });

    // У changeClientPhone контракт не декларує 410: неприйнятий код — 400 code_invalid (рішення Human, варіант Б).
    const expectCodeRejected = (res: Awaited<ReturnType<typeof changePhone>>) => {
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('code_invalid');
      assertContractResponse('changeClientPhone', res);
    };

    it('AC-F-008: непідтверджений новий номер (неправильний або відсутній код) залишає старий номер', async () => {
      expectCodeRejected(await change('123456'));
      await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      expectCodeRejected(await change(wrongCode(t.sms.lastCode(NEW_PHONE))));
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
    });

    it('AC-F-008 / BDD-007: номер, зайнятий до збереження, залишає старі дані без змін (409)', async () => {
      await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      const code = t.sms.lastCode(NEW_PHONE);
      expect((await createClientProfile(t, admin.token, { firstName: 'Інший', lastName: 'Клієнт', phone: NEW_PHONE })).statusCode).toBe(201);
      const res = await change(code);
      expect(res.statusCode).toBe(409);
      assertContractResponse('changeClientPhone', res);
      expect((await current(client.token)).statusCode).toBe(200);
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
    });

    it('AC-F-008: одночасна зміна двох профілів на один номер не створює дубля', async () => {
      const other = await createInvitedClient(t, admin.token, THIRD_PHONE);
      await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      const codeA = t.sms.lastCode(NEW_PHONE);
      await requestPhoneChangeCode(t, other.token, NEW_PHONE);
      const codeB = t.sms.lastCode(NEW_PHONE);
      const results = await Promise.all([
        change(codeA),
        changePhone(t, other.token, { currentPassword: CLIENT_PASSWORD, newPhone: NEW_PHONE, code: codeB }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    });

    it('AC-F-006: код зміни номера прив’язаний до номера й дії', async () => {
      await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      const phoneChangeCode = t.sms.lastCode(NEW_PHONE);
      expectCodeRejected(await change(phoneChangeCode, { newPhone: THIRD_PHONE }));
      expect((await confirmRegistration(t, NEW_PHONE, phoneChangeCode)).statusCode).toBe(410);

      await requestRegistrationCode(t, THIRD_PHONE);
      const registrationCode = t.sms.lastCode(THIRD_PHONE);
      expectCodeRejected(await change(registrationCode, { newPhone: THIRD_PHONE }));
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
    });

    it('AC-F-073: відхилене надсилання коду для нового номера не змінює номер', async () => {
      t.sms.nextResult = { status: 'rejected' };
      const res = await requestPhoneChangeCode(t, client.token, NEW_PHONE);
      expect(res.statusCode).toBe(502);
      assertContractResponse('requestClientPhoneChangeCode', res);
      expect((await getProfile(t, client.token, client.id)).json().phone).toBe(PHONE);
    });
  });

  describe('REQ-F-009, REQ-F-010 особисте відновлення доступу', () => {
    const review = (clientId: string, result: 'positive' | 'negative', token = admin.token, extra: Record<string, unknown> = {}) =>
      t.app.inject({ method: 'POST', url: '/auth/client-access-recoveries', headers: bearer(token), payload: { clientId, result, ...extra } });
    const requestCode = (recoveryId: string, passwordLinkToken: string, newPhone = NEW_PHONE) =>
      t.app.inject({ method: 'POST', url: `/client-access-recoveries/${recoveryId}/phone-code-requests`, payload: { passwordLinkToken, newPhone } });
    const confirmPhone = (recoveryId: string, passwordLinkToken: string, code: string, newPhone = NEW_PHONE) =>
      t.app.inject({ method: 'POST', url: `/client-access-recoveries/${recoveryId}/phone-confirmation`, payload: { passwordLinkToken, newPhone, code } });
    const complete = (recoveryId: string, passwordLinkToken: string, newPassword = NEW_PASSWORD) =>
      t.app.inject({ method: 'POST', url: `/client-access-recoveries/${recoveryId}/completion`, payload: { passwordLinkToken, newPassword } });

    async function positiveReview(clientId = client.id) {
      const res = await review(clientId, 'positive');
      expect(res.statusCode, `recordClientAccessRecoveryReview: ${res.body}`).toBe(201);
      return { id: res.json().id as string, token: res.json().passwordLinkToken as string };
    }
    async function confirmNewPhone(recovery: { id: string; token: string }, newPhone = NEW_PHONE) {
      expect((await requestCode(recovery.id, recovery.token, newPhone)).statusCode).toBe(202);
      const res = await confirmPhone(recovery.id, recovery.token, t.sms.lastCode(newPhone), newPhone);
      expect(res.statusCode, `confirmRecoveryPhone: ${res.body}`).toBe(200);
      return res;
    }
    const oldAccessWorks = async () => (await loginClient(t, PHONE, CLIENT_PASSWORD)).statusCode === 200;

    it('AC-F-009 / BDD-008: позитивний результат фіксує адміністратора й час і видає посилання на 24 години', async () => {
      t.clock.set('2026-12-21T07:00:00Z'); // 09:00 за Києвом
      const res = await review(client.id, 'positive');
      expect(res.statusCode).toBe(201);
      assertContractResponse('recordClientAccessRecoveryReview', res);
      expect(res.json()).toMatchObject({ clientId: client.id, administratorId: admin.id, result: 'positive', passwordLinkToken: expect.any(String) });
      expect(new Date(res.json().reviewedAt).toISOString()).toBe('2026-12-21T07:00:00.000Z');
      expect(new Date(res.json().passwordLinkExpiresAt).toISOString()).toBe('2026-12-22T07:00:00.000Z');
    });

    it('AC-F-009 / BDD-008: негативний результат не запускає зміну доступу', async () => {
      const res = await review(client.id, 'negative');
      expect(res.statusCode).toBe(201);
      expect(res.json().result).toBe('negative');
      expect(res.json().passwordLinkToken).toBeUndefined();
      const attempt = await requestCode(res.json().id, 'no-link-for-negative-review');
      expect(attempt.statusCode).toBe(410);
      assertContractResponse('requestRecoveryPhoneCode', attempt);
      expect(await oldAccessWorks()).toBe(true);
    });

    it('AC-F-009 / BDD-008: у збережених даних перевірки немає реквізитів документа', async () => {
      const res = await review(client.id, 'positive', admin.token, { documentNumber: 'КВ 123456 документ' });
      expect([201, 400]).toContain(res.statusCode);
      expect(await storedText()).not.toContain('КВ 123456');
    });

    it('AC-F-009: ветеринар і клієнт не фіксують перевірку (403)', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const byVet = await review(client.id, 'positive', vet.token);
      expect(byVet.statusCode).toBe(403);
      assertContractResponse('recordClientAccessRecoveryReview', byVet);
      expect((await review(client.id, 'positive', client.token)).statusCode).toBe(403);
    });

    it('AC-F-009 / BDD-008: посилання о 09:00, підтвердження о 10:00, пароль о 10:10 — дані змінено разом, сеанси завершено', async () => {
      t.clock.set('2026-12-21T07:00:00Z');
      const recovery = await positiveReview();
      t.clock.set('2026-12-21T07:58:00Z');
      expect((await requestCode(recovery.id, recovery.token)).statusCode).toBe(202);
      const code = t.sms.lastCode(NEW_PHONE);
      t.clock.set('2026-12-21T08:00:00Z');
      const confirmed = await confirmPhone(recovery.id, recovery.token, code);
      expect(confirmed.statusCode).toBe(200);
      assertContractResponse('confirmRecoveryPhone', confirmed);
      expect(confirmed.json().newPhone).toBe(NEW_PHONE);
      expect(await oldAccessWorks()).toBe(true);
      t.clock.set('2026-12-21T08:10:00Z');
      const done = await complete(recovery.id, recovery.token);
      expect(done.statusCode).toBe(204);
      assertContractResponse('completeClientAccessRecovery', done);
      expect((await current(client.token)).statusCode).toBe(401);
      expect((await loginClient(t, PHONE, CLIENT_PASSWORD)).statusCode).toBe(401);
      expect((await loginClient(t, NEW_PHONE, CLIENT_PASSWORD)).statusCode).toBe(401);
      expect((await loginClient(t, NEW_PHONE, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-009: без підтвердження номера завершення неможливе; старі дані не змінюються', async () => {
      const recovery = await positiveReview();
      const res = await complete(recovery.id, recovery.token);
      expect(res.statusCode).toBe(409);
      assertContractResponse('completeClientAccessRecovery', res);
      expect(await oldAccessWorks()).toBe(true);
    });

    it('AC-F-009 / BDD-008: підтвердження номера чинне до межі 24 годин посилання без окремого таймера', async () => {
      t.clock.set('2026-12-21T07:00:00Z');
      const recovery = await positiveReview();
      t.clock.set('2026-12-21T07:05:00Z');
      await confirmNewPhone(recovery);
      t.clock.set('2026-12-22T06:59:59Z');
      expect((await complete(recovery.id, recovery.token)).statusCode).toBe(204);
    });

    it('AC-F-009 / BDD-008: після 24 годин посилання завершити операцію не можна; старі дані без змін', async () => {
      t.clock.set('2026-12-21T07:00:00Z');
      const recovery = await positiveReview();
      await confirmNewPhone(recovery);
      t.clock.set('2026-12-22T07:00:00Z');
      const res = await complete(recovery.id, recovery.token);
      expect(res.statusCode).toBe(410);
      assertContractResponse('completeClientAccessRecovery', res);
      expect(await oldAccessWorks()).toBe(true);
    });

    it('AC-F-009 / BDD-008: успішно використане посилання повторно не діє', async () => {
      const recovery = await positiveReview();
      await confirmNewPhone(recovery);
      expect((await complete(recovery.id, recovery.token)).statusCode).toBe(204);
      expect((await complete(recovery.id, recovery.token, 'ще один довгий пароль клієнта')).statusCode).toBe(410);
      expect((await loginClient(t, NEW_PHONE, NEW_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-009 / BDD-008: нове посилання скасовує попередню операцію й потребує нового підтвердження номера', async () => {
      const first = await positiveReview();
      await confirmNewPhone(first);
      const second = await positiveReview();
      expect((await complete(first.id, first.token)).statusCode).toBe(410);
      expect((await complete(second.id, second.token)).statusCode).toBe(409);
      expect(await oldAccessWorks()).toBe(true);
    });

    it('AC-F-009 / BDD-008: повтор SMS замінює лише код, а посилання лишається чинним', async () => {
      const recovery = await positiveReview();
      await requestCode(recovery.id, recovery.token);
      const oldCode = t.sms.lastCode(NEW_PHONE);
      t.clock.advance({ seconds: 60 });
      expect((await requestCode(recovery.id, recovery.token)).statusCode).toBe(202);
      const newCode = t.sms.lastCode(NEW_PHONE);
      expect(newCode).not.toBe(oldCode);
      expect((await confirmPhone(recovery.id, recovery.token, oldCode)).statusCode).toBe(410);
      expect((await confirmPhone(recovery.id, recovery.token, newCode)).statusCode).toBe(200);
      expect((await complete(recovery.id, recovery.token)).statusCode).toBe(204);
    });

    it('AC-F-009 / BDD-008: код іншого номера, профілю чи операції не приймається', async () => {
      const other = await createInvitedClient(t, admin.token, THIRD_PHONE);
      const mine = await positiveReview();
      const theirs = await positiveReview(other.id);
      await requestCode(theirs.id, theirs.token);
      const theirCode = t.sms.lastCode(NEW_PHONE);
      const crossOperation = await confirmPhone(mine.id, mine.token, theirCode);
      expect(crossOperation.statusCode).toBe(410);
      assertContractResponse('confirmRecoveryPhone', crossOperation);
      expect((await confirmPhone(mine.id, theirs.token, theirCode)).statusCode).toBe(410);
      t.clock.advance({ seconds: 60 });
      await requestCode(mine.id, mine.token);
      expect((await confirmPhone(mine.id, mine.token, t.sms.lastCode(NEW_PHONE), '+380661234567')).statusCode).toBe(410);
      expect((await complete(mine.id, mine.token)).statusCode).toBe(409);
    });

    it('AC-F-009 / BDD-008: номер, зайнятий до остаточного збереження, залишає старі номер і пароль', async () => {
      const recovery = await positiveReview();
      await confirmNewPhone(recovery);
      expect((await createClientProfile(t, admin.token, { firstName: 'Інший', lastName: 'Клієнт', phone: NEW_PHONE })).statusCode).toBe(201);
      const res = await complete(recovery.id, recovery.token);
      expect(res.statusCode).toBe(409);
      expect(await oldAccessWorks()).toBe(true);
      expect((await getProfile(t, admin.token, client.id)).json().phone).toBe(PHONE);
    });

    it('AC-F-009: неіснуюча операція — 404; недопустимий пароль — 400 без змін', async () => {
      const missing = await requestCode('00000000-0000-4000-8000-000000000000', 'x');
      expect(missing.statusCode).toBe(404);
      assertContractResponse('requestRecoveryPhoneCode', missing);
      const recovery = await positiveReview();
      await confirmNewPhone(recovery);
      const short = await complete(recovery.id, recovery.token, 'п'.repeat(14));
      expect(short.statusCode).toBe(400);
      expect(await oldAccessWorks()).toBe(true);
    });
  });

  describe('REQ-NF-014 секрети відновлення', () => {
    it('AC-NF-014: SMS-коди, посилання й сеанси не зберігаються відкрито й не журналюються', async () => {
      await requestPasswordReset(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      const reviewRes = await t.app.inject({
        method: 'POST',
        url: '/auth/client-access-recoveries',
        headers: bearer(admin.token),
        payload: { clientId: client.id, result: 'positive' },
      });
      const linkToken = reviewRes.json().passwordLinkToken as string;
      expect(typeof linkToken).toBe('string');
      const stored = await storedText();
      for (const secret of [code, linkToken, client.token]) expect(stored).not.toContain(secret);
      const log = JSON.stringify(t.logRecords());
      for (const secret of [code, linkToken, client.token, CLIENT_PASSWORD]) expect(log).not.toContain(secret);
    });
  });
});
