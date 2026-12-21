import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  bearer,
  createActiveStaff,
  createPendingStaff,
  currentSession,
  issuePasswordLink,
  loginStaff,
  seedAdministrator,
  setStaffPassword,
  startSession,
  STAFF_PASSWORD,
  type StaffUser,
} from '../support/staff.ts';

/** Усі текстові значення всіх таблиць — для огляду сховища (AC-NF-014). */
async function allStoredText(): Promise<string[]> {
  const db = testDb();
  const { rows: columns } = await sql<{ table_name: string; column_name: string }>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying')`.execute(db);
  const values: string[] = [];
  for (const { table_name, column_name } of columns) {
    const { rows } = await sql<{ v: string | null }>`SELECT ${sql.ref(column_name)} AS v FROM ${sql.table(table_name)}`.execute(db);
    values.push(...rows.map((r) => r.v).filter((v): v is string => v !== null));
  }
  return values;
}

// Пакет F01 (#8), тести T01 (#4): паролі, одноразові посилання, зберігання секретів.
describe('F01 паролі й одноразові посилання працівників', () => {
  let t: TestApp;
  let admin: StaffUser;

  beforeAll(async () => {
    t = await createTestApp({ db: testDb() });
  });
  beforeEach(async () => {
    await resetDatabase();
    t.clock.set('2026-12-21T08:00:00Z');
    admin = await seedAdministrator(t);
  });
  afterAll(async () => {
    await t.app.close();
    await closeTestDb();
  });

  describe('REQ-F-014 пароль працівника через посилання', () => {
    it('AC-F-014: адміністратор видає посилання строком на 24 години', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await issuePasswordLink(t, admin.token, id);
      expect(res.statusCode).toBe(201);
      assertContractResponse('createStaffPasswordLink', res);
      expect(new Date(res.json().expiresAt).toISOString()).toBe('2026-12-22T08:00:00.000Z');
    });

    it('AC-F-014: ветеринар не видає посилання (403)', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await issuePasswordLink(t, vet.token, admin.id);
      expect(res.statusCode).toBe(403);
      assertContractResponse('createStaffPasswordLink', res);
    });

    it('AC-F-014: адміністратор не задає пароль — пароль із запиту створення не діє', async () => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/staff-accounts',
        headers: bearer(admin.token),
        payload: { login: 'vet.ivan', role: 'veterinarian', password: STAFF_PASSWORD },
      });
      expect([201, 400]).toContain(res.statusCode);
      expect((await loginStaff(t, 'vet.ivan', STAFF_PASSWORD)).statusCode).toBe(401);
    });

    it('AC-F-014 / BDD-009: працівник сам установлює пароль; повторне використання посилання відхиляється', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const token = (await issuePasswordLink(t, admin.token, id)).json().token as string;
      const first = await setStaffPassword(t, token, STAFF_PASSWORD);
      expect(first.statusCode).toBe(204);
      assertContractResponse('setStaffPasswordFromLink', first);
      const again = await setStaffPassword(t, token, 'інший довгий пароль працівника');
      expect(again.statusCode).toBe(410);
      assertContractResponse('setStaffPasswordFromLink', again);
      expect((await loginStaff(t, 'vet.ivan', STAFF_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-F-014: посилання діє до завершення 24 годин і відхиляється після', async () => {
      const early = (await issuePasswordLink(t, admin.token, await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian'))).json().token as string;
      const late = (await issuePasswordLink(t, admin.token, await createPendingStaff(t, admin.token, 'vet.petro', 'veterinarian'))).json().token as string;
      t.clock.set('2026-12-22T07:59:59Z');
      expect((await setStaffPassword(t, early, STAFF_PASSWORD)).statusCode).toBe(204);
      t.clock.set('2026-12-22T08:00:00Z');
      expect((await setStaffPassword(t, late, STAFF_PASSWORD)).statusCode).toBe(410);
    });

    it('AC-F-014: нове посилання робить попереднє непридатним', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const old = (await issuePasswordLink(t, admin.token, id)).json().token as string;
      const fresh = (await issuePasswordLink(t, admin.token, id)).json().token as string;
      expect((await setStaffPassword(t, old, STAFF_PASSWORD)).statusCode).toBe(410);
      expect((await setStaffPassword(t, fresh, STAFF_PASSWORD)).statusCode).toBe(204);
    });

    it('AC-F-014: довільний токен відхиляється як недійсне посилання', async () => {
      const res = await setStaffPassword(t, 'no-such-link-token', STAFF_PASSWORD);
      expect(res.statusCode).toBe(410);
      expect(res.json().code).toBe('link_invalid');
    });
  });

  describe('REQ-F-010 завершення сеансів при відновленні пароля працівника', () => {
    it('AC-F-010 / BDD-009: відновлення за новим посиланням завершує всі сеанси; працює лише новий пароль', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const secondDevice = await startSession(t, vet.login, STAFF_PASSWORD);
      const link = (await issuePasswordLink(t, admin.token, vet.id)).json().token as string;
      expect((await setStaffPassword(t, link, 'новий довгий пароль працівника')).statusCode).toBe(204);
      expect((await currentSession(t, vet.token)).statusCode).toBe(401);
      expect((await currentSession(t, secondDevice)).statusCode).toBe(401);
      expect((await loginStaff(t, vet.login, STAFF_PASSWORD)).statusCode).toBe(401);
      expect((await loginStaff(t, vet.login, 'новий довгий пароль працівника')).statusCode).toBe(200);
    });

    it('AC-F-010: невдала операція (прострочене посилання) не змінює чинних даних доступу', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const link = (await issuePasswordLink(t, admin.token, vet.id)).json().token as string;
      t.clock.advance({ hours: 24 });
      expect((await setStaffPassword(t, link, 'новий довгий пароль працівника')).statusCode).toBe(410);
      expect((await loginStaff(t, vet.login, STAFF_PASSWORD)).statusCode).toBe(200);
    });
  });

  describe('REQ-NF-010 правила пароля', () => {
    const passwordFor = async (login: string) => {
      const id = await createPendingStaff(t, admin.token, login, 'veterinarian');
      return (await issuePasswordLink(t, admin.token, id)).json().token as string;
    };

    it.each([
      ['15 кодових точок', 'п'.repeat(15)],
      ['128 кодових точок', 'п'.repeat(128)],
      ['128 емодзі (256 одиниць UTF-16)', '😀'.repeat(128)],
      ['без цифр і великих літер', 'aaaaaaaaaaaaaaa'],
      ['пробіли всередині й на краях', '  пароль з пробілами  '],
      ['літера + комбінований наголос = 2 кодові точки', 'e\u0301'.repeat(7) + 'x'],
    ])('AC-NF-010: допустимий пароль приймається (%s)', async (_case, password) => {
      expect((await setStaffPassword(t, await passwordFor('vet.ok'), password)).statusCode).toBe(204);
      expect((await loginStaff(t, 'vet.ok', password)).statusCode).toBe(200);
    });

    it.each([
      ['14 кодових точок', 'п'.repeat(14)],
      ['129 кодових точок', 'п'.repeat(129)],
      ['129 емодзі', '😀'.repeat(129)],
      ['7 літер із наголосом = 14 кодових точок', 'e\u0301'.repeat(7)],
    ])('AC-NF-010: пароль поза межами відхиляється (%s), посилання лишається чинним', async (_case, password) => {
      const token = await passwordFor('vet.bad');
      const res = await setStaffPassword(t, token, password);
      expect(res.statusCode).toBe(400);
      assertContractResponse('setStaffPasswordFromLink', res);
      expect((await setStaffPassword(t, token, STAFF_PASSWORD)).statusCode).toBe(204);
    });

    it('AC-NF-010: пароль не обрізається і не нормалізується', async () => {
      await setStaffPassword(t, await passwordFor('vet.exact'), '  пароль з пробілами  ');
      expect((await loginStaff(t, 'vet.exact', 'пароль з пробілами')).statusCode).toBe(401);

      const decomposed = 'cafe\u0301 пароль довгий';
      const composed = decomposed.normalize('NFC');
      expect(composed).not.toBe(decomposed);
      await setStaffPassword(t, await passwordFor('vet.nfc'), decomposed);
      expect((await loginStaff(t, 'vet.nfc', composed)).statusCode).toBe(401);
      expect((await loginStaff(t, 'vet.nfc', decomposed)).statusCode).toBe(200);
    });
  });

  describe('REQ-NF-014 зберігання секретів', () => {
    it('AC-NF-014: пароль зберігається лише як хеш Argon2id з погодженими параметрами (DEP-005)', async () => {
      await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian', 'контрольний пароль для огляду сховища');
      const stored = await allStoredText();
      expect(stored.some((v) => v.includes('контрольний пароль для огляду сховища'))).toBe(false);
      const hashes = stored.filter((v) => v.startsWith('$argon2'));
      expect(hashes.length).toBeGreaterThanOrEqual(2);
      for (const hash of hashes) expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    });

    it('AC-NF-014: токени посилань і сеансів не зберігаються у відкритому вигляді', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const link = (await issuePasswordLink(t, admin.token, id)).json().token as string;
      const stored = await allStoredText();
      expect(stored.some((v) => v.includes(link))).toBe(false);
      expect(stored.some((v) => v.includes(admin.token))).toBe(false);
    });

    it('AC-NF-014: паролі, токени посилань і сеансів не потрапляють до журналу', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian', 'контрольний пароль для журналу дій');
      const link = (await issuePasswordLink(t, admin.token, vet.id)).json().token as string;
      const text = JSON.stringify(t.logRecords());
      for (const secret of ['контрольний пароль для журналу дій', link, vet.token, admin.token]) {
        expect(text).not.toContain(secret);
      }
    });
  });
});
