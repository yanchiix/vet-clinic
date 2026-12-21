import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import {
  CLIENT_PASSWORD,
  confirmRegistration,
  createClientProfile,
  getProfile,
  loginClient,
  registerClient,
  requestRegistrationCode,
} from '../support/clients.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { seedAdministrator, type StaffUser } from '../support/staff.ts';

const PHONE = '+380671234567';
const OTHER_PHONE = '+380501112233';
/** Інший код, ніж виданий (щоб гарантовано неправильний). */
const wrongCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

// Пакет F02 (#9), тести T01 (#4): профіль, номер, самостійна реєстрація, SMS-коди.
describe('F02 профіль і самостійна реєстрація клієнта', () => {
  let t: TestApp;
  let admin: StaffUser;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z'); // 10:00:00 за Києвом
    t.sms.reset();
    admin = await seedAdministrator(t);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-001 профіль клієнта без тварин', () => {
    it('AC-F-001 / BDD-001: самостійна реєстрація без пошти й тварин створює профіль і надає доступ', async () => {
      await requestRegistrationCode(t, PHONE);
      const res = await confirmRegistration(t, PHONE, t.sms.lastCode(PHONE));
      expect(res.statusCode).toBe(201);
      assertContractResponse('confirmClientRegistration', res);
      expect(res.json()).toMatchObject({ firstName: 'Олена', lastName: 'Коваль', phone: PHONE, pets: [] });
      expect(res.json().email ?? null).toBeNull();
      expect((await loginClient(t, PHONE)).statusCode).toBe(200);
    });

    it('AC-F-001: адміністратор створює профіль без пошти й доступу для входу', async () => {
      const res = await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: PHONE });
      expect(res.statusCode).toBe(201);
      assertContractResponse('createClientProfile', res);
      const profile = await getProfile(t, admin.token, res.json().id);
      expect(profile.statusCode).toBe(200);
      assertContractResponse('getClientProfile', profile);
      expect(profile.json()).toMatchObject({ phone: PHONE, pets: [] });
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
    });
  });

  describe('REQ-F-002 формат і унікальність телефону', () => {
    it('AC-F-002: номер нормалізується — пробіли, дужки й дефіси прибираються', async () => {
      const res = await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: '+380 (67) 123-45-67' });
      expect(res.statusCode).toBe(201);
      expect(res.json().phone).toBe(PHONE);
    });

    it.each([
      ['без коду країни', '0671234567'],
      ['без плюса', '380671234567'],
      ['інша країна', '+48123456789'],
      ['8 цифр після +380', '+38067123456'],
      ['10 цифр після +380', '+3806712345678'],
      ['літери', '+380 67 abc 45 67'],
      ['інші розділювачі', '+380.67.123.45.67'],
    ])('AC-F-002: номер відхиляється (%s) без доповнення', async (_case, phone) => {
      const created = await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone });
      expect(created.statusCode).toBe(400);
      assertContractResponse('createClientProfile', created);
      const registration = await requestRegistrationCode(t, phone);
      expect(registration.statusCode).toBe(400);
      assertContractResponse('requestClientRegistrationCode', registration);
      expect(t.sms.sent).toEqual([]);
    });

    it('AC-F-002 / BDD-002: +380 (67) 123-45-67 і +380671234567 — один номер; другий профіль не створюється', async () => {
      await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: PHONE });
      const duplicate = await createClientProfile(t, admin.token, { firstName: 'Інший', lastName: 'Клієнт', phone: '+380 (67) 123-45-67' });
      expect(duplicate.statusCode).toBe(409);
      assertContractResponse('createClientProfile', duplicate);
      const registration = await requestRegistrationCode(t, '+380 (67) 123-45-67');
      expect(registration.statusCode).toBe(409);
      expect(registration.json().code).toBe('phone_already_registered');
      assertContractResponse('requestClientRegistrationCode', registration);
      expect(t.sms.sent).toEqual([]);
    });

    it('AC-F-002: одночасне створення профілів з одним номером дає один профіль', async () => {
      const results = await Promise.all([
        createClientProfile(t, admin.token, { firstName: 'А', lastName: 'А', phone: PHONE }),
        createClientProfile(t, admin.token, { firstName: 'Б', lastName: 'Б', phone: '+380 67 123 45 67' }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    });

    it('AC-F-002: одночасне підтвердження реєстрації й створення профілю адміністратором не створюють дубля', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      const [registration, created] = await Promise.all([
        confirmRegistration(t, PHONE, code),
        createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: PHONE }),
      ]);
      expect([registration.statusCode, created.statusCode].filter((s) => s === 201)).toHaveLength(1);
      assertContractResponse('confirmClientRegistration', registration);
    });
  });

  describe('REQ-F-003 самостійна реєстрація', () => {
    it('AC-F-003: запит коду повертає стан requested і строк повтору 60 секунд', async () => {
      const res = await requestRegistrationCode(t, PHONE);
      expect(res.statusCode).toBe(202);
      assertContractResponse('requestClientRegistrationCode', res);
      expect(res.json()).toEqual({ status: 'requested', retryAfterSeconds: 60 });
      expect(t.sms.countTo(PHONE)).toBe(1);
    });

    it('AC-F-003: неправильний код не завершує реєстрацію', async () => {
      await requestRegistrationCode(t, PHONE);
      const res = await confirmRegistration(t, PHONE, wrongCode(t.sms.lastCode(PHONE)));
      expect(res.statusCode).toBe(410);
      expect(res.json().code).toBe('code_invalid');
      assertContractResponse('confirmClientRegistration', res);
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
    });

    it('AC-F-003: прострочений код не завершує реєстрацію', async () => {
      await requestRegistrationCode(t, PHONE);
      t.clock.advance({ minutes: 5 });
      expect((await confirmRegistration(t, PHONE, t.sms.lastCode(PHONE))).statusCode).toBe(410);
      expect((await createClientProfile(t, admin.token, { firstName: 'П', lastName: 'Ш', phone: PHONE })).statusCode).toBe(201);
    });

    it('AC-F-003 / BDD-002: профіль адміністратора не дублюється й не привласнюється повторною реєстрацією', async () => {
      const created = await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: PHONE });
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(409);
      expect((await confirmRegistration(t, PHONE, '123456')).statusCode).toBe(410);
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
      expect((await getProfile(t, admin.token, created.json().id)).json()).toMatchObject({ firstName: 'Петро', lastName: 'Шевченко' });
    });

    it('AC-F-003: номер, зайнятий після видачі коду, не дає завершити реєстрацію', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      expect((await createClientProfile(t, admin.token, { firstName: 'Петро', lastName: 'Шевченко', phone: PHONE })).statusCode).toBe(201);
      const res = await confirmRegistration(t, PHONE, code);
      expect(res.statusCode).toBe(410);
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
    });
  });

  describe('REQ-F-006 життєвий цикл SMS-коду', () => {
    it('AC-F-006 / BDD-003: повтор через 59 секунд недоступний, через 60 — видає новий код, старий відхиляється', async () => {
      await requestRegistrationCode(t, PHONE);
      const codeA = t.sms.lastCode(PHONE);
      t.clock.set('2026-12-21T08:00:59Z');
      const early = await requestRegistrationCode(t, PHONE);
      expect(early.statusCode).toBe(400);
      assertContractResponse('requestClientRegistrationCode', early);
      expect(t.sms.countTo(PHONE)).toBe(1);
      t.clock.set('2026-12-21T08:01:00Z');
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(202);
      const codeB = t.sms.lastCode(PHONE);
      expect(t.sms.countTo(PHONE)).toBe(2);
      expect(codeB).not.toBe(codeA);
      expect((await confirmRegistration(t, PHONE, codeA)).statusCode).toBe(410);
      expect((await confirmRegistration(t, PHONE, codeB)).statusCode).toBe(201);
    });

    it('AC-F-006: код приймається до завершення 5 хвилин', async () => {
      await requestRegistrationCode(t, PHONE);
      t.clock.set('2026-12-21T08:04:59Z');
      expect((await confirmRegistration(t, PHONE, t.sms.lastCode(PHONE))).statusCode).toBe(201);
    });

    it('AC-F-006 / BDD-003: код нового повтору діє власні 5 хвилин', async () => {
      await requestRegistrationCode(t, PHONE);
      t.clock.set('2026-12-21T08:01:00Z');
      await requestRegistrationCode(t, PHONE);
      const codeB = t.sms.lastCode(PHONE);
      t.clock.set('2026-12-21T08:06:00Z');
      expect((await confirmRegistration(t, PHONE, codeB)).statusCode).toBe(410);
    });

    it('AC-F-006: 4 неправильні спроби не заважають правильному коду', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      for (let i = 0; i < 4; i += 1) expect((await confirmRegistration(t, PHONE, wrongCode(code))).statusCode).toBe(410);
      expect((await confirmRegistration(t, PHONE, code)).statusCode).toBe(201);
    });

    it('AC-F-006 / BDD-003: після 5 неправильних спроб правильний код відхиляється', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      for (let i = 0; i < 5; i += 1) await confirmRegistration(t, PHONE, wrongCode(code));
      const res = await confirmRegistration(t, PHONE, code);
      expect(res.statusCode).toBe(410);
      assertContractResponse('confirmClientRegistration', res);
    });

    it('AC-F-006: використаний код повторно не приймається', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      expect((await confirmRegistration(t, PHONE, code)).statusCode).toBe(201);
      expect((await confirmRegistration(t, PHONE, code, 'інший довгий пароль клієнта')).statusCode).toBe(410);
      expect((await loginClient(t, PHONE, CLIENT_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-006: одночасні підтвердження одним кодом створюють один профіль', async () => {
      await requestRegistrationCode(t, PHONE);
      const code = t.sms.lastCode(PHONE);
      const results = await Promise.all([confirmRegistration(t, PHONE, code), confirmRegistration(t, PHONE, code)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 410]);
    });

    it('AC-F-006: код прив’язаний до номера — для іншого номера не приймається', async () => {
      await requestRegistrationCode(t, PHONE);
      await requestRegistrationCode(t, OTHER_PHONE);
      expect((await confirmRegistration(t, OTHER_PHONE, t.sms.lastCode(PHONE))).statusCode).toBe(410);
    });
  });

  describe('REQ-F-073, REQ-NF-006 помилка SMS-сервісу', () => {
    it('AC-F-073 / BDD-049: відхилене надсилання повідомляється, номер не підтверджено, повтор — за правилом 60 секунд', async () => {
      t.sms.nextResult = { status: 'rejected' };
      const res = await requestRegistrationCode(t, PHONE);
      expect(res.statusCode).toBe(502);
      expect(res.json().code).toBe('sms_unconfirmed');
      assertContractResponse('requestClientRegistrationCode', res);
      t.sms.nextResult = { status: 'accepted' };
      t.clock.set('2026-12-21T08:00:59Z');
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(400);
      t.clock.set('2026-12-21T08:01:00Z');
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(202);
    });

    it('AC-F-073: тайм-аут сервісу повідомляється як непідтверджене надсилання й не завершує реєстрацію', async () => {
      t.sms.nextResult = { status: 'timeout' };
      const res = await requestRegistrationCode(t, PHONE);
      expect(res.statusCode).toBe(502);
      expect(res.json().code).toBe('sms_unconfirmed');
      expect((await createClientProfile(t, admin.token, { firstName: 'П', lastName: 'Ш', phone: PHONE })).statusCode).toBe(201);
    });

    it('AC-F-073: позитивна відповідь сервісу сама не завершує реєстрацію', async () => {
      expect((await requestRegistrationCode(t, PHONE)).statusCode).toBe(202);
      expect((await loginClient(t, PHONE)).statusCode).toBe(401);
      expect((await createClientProfile(t, admin.token, { firstName: 'П', lastName: 'Ш', phone: PHONE })).statusCode).toBe(201);
    });

    it('AC-NF-006: якщо сервіс не відповідає, очікування припиняється через 10 секунд', async () => {
      const slow = await createTestApp({ db: testDb() });
      try {
        slow.clock.set('2026-12-21T08:00:00Z');
        slow.sms.nextResult = 'hang';
        const started = performance.now();
        const res = await requestRegistrationCode(slow, PHONE);
        const elapsed = performance.now() - started;
        expect(res.statusCode).toBe(502);
        expect(res.json().code).toBe('sms_unconfirmed');
        expect(elapsed).toBeGreaterThanOrEqual(9_900);
        expect(elapsed).toBeLessThan(11_500);
      } finally {
        await slow.app.close();
      }
    }, 20_000);
  });

  describe('REQ-NF-014 SMS-коди не зберігаються й не журналюються відкрито', () => {
    it('AC-NF-014: код відсутній у журналі', async () => {
      const client = await registerClient(t, PHONE);
      const code = t.sms.sent[0]?.text.match(/\d{6}/)?.[0] ?? '';
      expect(code).not.toBe('');
      const text = JSON.stringify(t.logRecords());
      for (const secret of [code, client.token, CLIENT_PASSWORD]) expect(text).not.toContain(secret);
    });
  });
});
