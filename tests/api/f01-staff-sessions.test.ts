import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  bearer,
  createActiveStaff,
  createPendingStaff,
  currentSession,
  loginStaff,
  seedAdministrator,
  setBlocked,
  startSession,
  STAFF_PASSWORD,
  type StaffUser,
} from '../support/staff.ts';

// Пакет F01 (#8), тести T01 (#4): сеанси, захист входу, блокування працівників.
describe('F01 сеанси та захист доступу працівників', () => {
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

  describe('REQ-F-013 вхід працівника', () => {
    it('AC-F-013: правильні логін і пароль відкривають сеанс', async () => {
      const res = await loginStaff(t, admin.login, STAFF_PASSWORD);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ accessToken: expect.any(String), tokenType: 'Bearer' });
      assertContractResponse('createStaffSession', res);
    });

    it('AC-F-013: працівник без установленого пароля не входить', async () => {
      await createPendingStaff(t, admin.token, 'vet.new', 'veterinarian');
      expect((await loginStaff(t, 'vet.new', STAFF_PASSWORD)).statusCode).toBe(401);
    });
  });

  describe('REQ-F-075 поточний сеанс і вихід', () => {
    it('AC-F-075: поточний сеанс повертає ідентифікатор, роль і строк бездіяльності без секретів', async () => {
      const res = await currentSession(t, admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ userId: admin.id, role: 'administrator', idleTimeoutMinutes: 30 });
      assertContractResponse('getCurrentSession', res);
    });

    it('AC-F-075 / BDD-052: вихід завершує лише поточний сеанс', async () => {
      const other = await startSession(t, admin.login, STAFF_PASSWORD);
      const res = await t.app.inject({ method: 'DELETE', url: '/auth/sessions/current', headers: bearer(admin.token) });
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteCurrentSession', res);
      expect((await currentSession(t, admin.token)).statusCode).toBe(401);
      expect((await currentSession(t, other)).statusCode).toBe(200);
    });

    it('AC-F-075: запит без токена отримує 401', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/auth/sessions/current' });
      expect(res.statusCode).toBe(401);
      assertContractResponse('getCurrentSession', res);
    });
  });

  describe('REQ-NF-011 захист входу від повторних помилок', () => {
    const wrong = 'неправильний пароль працівника';
    const failTimes = async (login: string, n: number) => {
      for (let i = 0; i < n; i += 1) expect((await loginStaff(t, login, wrong)).statusCode).toBe(401);
    };

    it('AC-NF-011 / BDD-005: після 5 помилок навіть правильний пароль не дає входу 15 хвилин', async () => {
      await failTimes(admin.login, 5);
      const locked = await loginStaff(t, admin.login, STAFF_PASSWORD);
      expect(locked.statusCode).toBe(429);
      assertContractResponse('createStaffSession', locked);
      t.clock.set('2026-12-21T08:14:59Z');
      expect((await loginStaff(t, admin.login, STAFF_PASSWORD)).statusCode).toBe(429);
    });

    it('AC-NF-011: спроби під час блокування не подовжують строк; після завершення правильний пароль працює', async () => {
      await failTimes(admin.login, 5);
      t.clock.set('2026-12-21T08:10:00Z');
      expect((await loginStaff(t, admin.login, wrong)).statusCode).toBe(429);
      t.clock.set('2026-12-21T08:15:00Z');
      expect((await loginStaff(t, admin.login, STAFF_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-NF-011: успішний вхід обнуляє лічильник', async () => {
      await failTimes(admin.login, 4);
      expect((await loginStaff(t, admin.login, STAFF_PASSWORD)).statusCode).toBe(200);
      await failTimes(admin.login, 4);
      expect((await loginStaff(t, admin.login, STAFF_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-NF-011: завершення блокування обнуляє лічильник', async () => {
      await failTimes(admin.login, 5);
      t.clock.set('2026-12-21T08:15:00Z');
      await failTimes(admin.login, 4);
      expect((await loginStaff(t, admin.login, STAFF_PASSWORD)).statusCode).toBe(200);
    });

    it('AC-NF-011: відповіді для неіснуючого логіна й неправильного пароля не розрізняються', async () => {
      const unknown = await loginStaff(t, 'no.such.login', wrong);
      const wrongPassword = await loginStaff(t, admin.login, wrong);
      expect(unknown.statusCode).toBe(401);
      expect(unknown.body).toBe(wrongPassword.body);
      for (let i = 0; i < 4; i += 1) {
        await loginStaff(t, 'no.such.login', wrong);
        await loginStaff(t, admin.login, wrong);
      }
      const unknownLocked = await loginStaff(t, 'no.such.login', wrong);
      const existingLocked = await loginStaff(t, admin.login, wrong);
      expect(unknownLocked.statusCode).toBe(429);
      expect(unknownLocked.body).toBe(existingLocked.body);
    });
  });

  describe('REQ-NF-012 завершення сеансу через бездіяльність', () => {
    it('AC-NF-012 / BDD-051: сеанс працівника завершується після 30 хвилин без запитів', async () => {
      t.clock.set('2026-12-21T08:29:59Z');
      expect((await currentSession(t, admin.token)).statusCode).toBe(200);
      t.clock.set('2026-12-21T08:59:59Z');
      expect((await currentSession(t, admin.token)).statusCode).toBe(401);
    });

    it('AC-NF-012: явний запит продовжує строк', async () => {
      t.clock.set('2026-12-21T08:20:00Z');
      expect((await t.app.inject({ method: 'GET', url: '/staff-accounts', headers: bearer(admin.token) })).statusCode).toBe(200);
      t.clock.set('2026-12-21T08:49:59Z');
      expect((await currentSession(t, admin.token)).statusCode).toBe(200);
    });

    it('AC-NF-012: прострочений сеанс не відновлюється, потрібен новий вхід', async () => {
      t.clock.set('2026-12-21T08:30:00Z');
      expect((await currentSession(t, admin.token)).statusCode).toBe(401);
      t.clock.set('2026-12-21T08:30:01Z');
      expect((await currentSession(t, admin.token)).statusCode).toBe(401);
      expect((await currentSession(t, await startSession(t, admin.login, STAFF_PASSWORD))).statusCode).toBe(200);
    });
  });

  describe('REQ-F-015, REQ-F-016 блокування й розблокування працівника', () => {
    it('AC-F-015 / BDD-010: блокування завершує сеанси й відхиляє захищені запити та вхід', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await setBlocked(t, admin.token, vet.id, true);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: vet.id, blocked: true, role: 'veterinarian' });
      assertContractResponse('changeStaffAccountAvailability', res);
      expect((await currentSession(t, vet.token)).statusCode).toBe(401);
      expect((await loginStaff(t, vet.login, STAFF_PASSWORD)).statusCode).toBe(401);
    });

    it('AC-F-015: блокування зберігає обліковий запис і його авторство', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      await setBlocked(t, admin.token, vet.id, true);
      const res = await t.app.inject({ method: 'GET', url: `/staff-accounts/${vet.id}`, headers: bearer(admin.token) });
      expect(res.json()).toEqual({ id: vet.id, login: 'vet.ivan', role: 'veterinarian', blocked: true });
    });

    it('AC-F-016 / BDD-010: після розблокування старий сеанс не працює, новий вхід надає права незмінної ролі', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      await setBlocked(t, admin.token, vet.id, true);
      const res = await setBlocked(t, admin.token, vet.id, false);
      expect(res.statusCode).toBe(200);
      expect(res.json().blocked).toBe(false);
      expect((await currentSession(t, vet.token)).statusCode).toBe(401);
      const fresh = await startSession(t, vet.login, STAFF_PASSWORD);
      expect((await currentSession(t, fresh)).json()).toMatchObject({ userId: vet.id, role: 'veterinarian' });
    });

    it('AC-F-015: ветеринар не блокує працівників (403)', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await setBlocked(t, vet.token, admin.id, true);
      expect(res.statusCode).toBe(403);
      assertContractResponse('changeStaffAccountAvailability', res);
    });

    it('AC-F-015: неіснуючий працівник — 404', async () => {
      const res = await setBlocked(t, admin.token, 'no-such-staff', true);
      expect(res.statusCode).toBe(404);
      assertContractResponse('changeStaffAccountAvailability', res);
    });
  });

  describe('REQ-F-017 захист адміністративного доступу', () => {
    it('AC-F-017 / BDD-011: самоблокування адміністратора відхиляється', async () => {
      const res = await setBlocked(t, admin.token, admin.id, true);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('self_block_forbidden');
      assertContractResponse('changeStaffAccountAvailability', res);
      expect((await currentSession(t, admin.token)).statusCode).toBe(200);
    });

    it('AC-F-017 / BDD-011: паралельні взаємні блокування не залишають систему без працездатного адміністратора', async () => {
      const second = await createActiveStaff(t, admin.token, 'admin.second', 'administrator');
      await createPendingStaff(t, admin.token, 'admin.nopassword', 'administrator');
      const results = await Promise.all([setBlocked(t, admin.token, second.id, true), setBlocked(t, second.token, admin.id, true)]);
      expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
      const survivor = results[0]?.statusCode === 200 ? admin : second;
      const list = await t.app.inject({ method: 'GET', url: '/staff-accounts?role=administrator&blocked=false', headers: bearer(survivor.token) });
      expect(list.json().items.map((i: { login: string }) => i.login)).toContain(survivor.login);
    });

    it('AC-F-017: адміністратор без пароля не зараховується як працездатна заміна', async () => {
      const second = await createActiveStaff(t, admin.token, 'admin.second', 'administrator');
      await createPendingStaff(t, admin.token, 'admin.nopassword', 'administrator');
      expect((await setBlocked(t, admin.token, second.id, true)).statusCode).toBe(200);
      // Тепер admin — єдиний працездатний; блокування його іншим шляхом неможливе, а самоблокування заборонене.
      const res = await setBlocked(t, admin.token, admin.id, true);
      expect(res.statusCode).toBe(403);
    });
  });

  describe('REQ-NF-015 серверне розмежування доступу', () => {
    it('AC-NF-015: довільний або завершений токен не надає доступу', async () => {
      expect((await currentSession(t, 'forged-token-value')).statusCode).toBe(401);
      await t.app.inject({ method: 'DELETE', url: '/auth/sessions/current', headers: bearer(admin.token) });
      expect((await t.app.inject({ method: 'GET', url: '/staff-accounts', headers: bearer(admin.token) })).statusCode).toBe(401);
    });

    it('AC-NF-015: заблокований працівник не виконує жодних захищених дій', async () => {
      const second = await createActiveStaff(t, admin.token, 'admin.second', 'administrator');
      await setBlocked(t, admin.token, second.id, true);
      for (const req of [
        { method: 'GET' as const, url: '/staff-accounts' },
        { method: 'POST' as const, url: '/staff-accounts', payload: { login: 'x.vet', role: 'veterinarian' } },
        { method: 'PATCH' as const, url: `/staff-accounts/${admin.id}`, payload: { blocked: true } },
      ]) {
        expect((await t.app.inject({ ...req, headers: bearer(second.token) })).statusCode).toBe(401);
      }
    });

    it('AC-NF-015: підстановка чужого ідентифікатора не розширює прав ветеринара', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const other = await createActiveStaff(t, admin.token, 'vet.petro', 'veterinarian');
      for (const req of [
        { method: 'GET' as const, url: `/staff-accounts/${other.id}` },
        { method: 'PATCH' as const, url: `/staff-accounts/${other.id}`, payload: { blocked: true } },
        { method: 'POST' as const, url: `/staff-accounts/${other.id}/password-links` },
        { method: 'DELETE' as const, url: `/staff-accounts/${other.id}?reason=x` },
      ]) {
        expect((await t.app.inject({ ...req, headers: bearer(vet.token) })).statusCode).toBe(403);
      }
    });
  });
});
