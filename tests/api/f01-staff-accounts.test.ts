import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFirstAdministrator } from '../../src/modules/staff/bootstrap.ts';
import { createTestApp, type TestApp } from '../support/app.ts';
import { assertContractResponse } from '../support/contract.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import {
  bearer,
  createActiveStaff,
  createPendingStaff,
  createStaffAccount,
  issuePasswordLink,
  loginStaff,
  seedAdministrator,
  setStaffPassword,
  STAFF_PASSWORD,
  type StaffUser,
} from '../support/staff.ts';

// Пакет F01 (#8), тести T01 (#4): облікові записи працівників.
describe('F01 облікові записи працівників', () => {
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

  describe('REQ-F-012 створення працівників', () => {
    it('AC-F-012 / BDD-009: після початкового налаштування перший адміністратор створює ветеринара', async () => {
      const res = await createStaffAccount(t, admin.token, 'vet.ivan', 'veterinarian');
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ login: 'vet.ivan', role: 'veterinarian', blocked: false });
      assertContractResponse('createStaffAccount', res);
    });

    it('AC-F-012: перший адміністратор створюється лише один раз при початковому налаштуванні', async () => {
      await expect(createFirstAdministrator({ db: testDb(), clock: t.clock }, 'admin.second')).rejects.toThrow();
    });

    it('AC-F-012: неавторизований користувач не створює робочий обліковий запис', async () => {
      const res = await t.app.inject({ method: 'POST', url: '/staff-accounts', payload: { login: 'intruder', role: 'administrator' } });
      expect(res.statusCode).toBe(401);
      assertContractResponse('createStaffAccount', res);
    });

    it('AC-F-012: ветеринар не створює робочий обліковий запис', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await createStaffAccount(t, vet.token, 'vet.other', 'veterinarian');
      expect(res.statusCode).toBe(403);
      assertContractResponse('createStaffAccount', res);
    });
  });

  describe('REQ-F-013 логін працівника', () => {
    it('AC-F-013: логіни довжиною 3 і 50 символів дозволені', async () => {
      expect((await createStaffAccount(t, admin.token, 'abc', 'veterinarian')).statusCode).toBe(201);
      expect((await createStaffAccount(t, admin.token, 'a'.repeat(50), 'veterinarian')).statusCode).toBe(201);
    });

    it.each([
      ['2 символи', 'ab'],
      ['51 символ', 'a'.repeat(51)],
      ['пробіл', 'vet ivan'],
      ['кирилиця', 'лікар.іван'],
    ])('AC-F-013: логін із порушенням правила (%s) відхиляється', async (_case, login) => {
      const res = await createStaffAccount(t, admin.token, login, 'veterinarian');
      expect(res.statusCode).toBe(400);
      assertContractResponse('createStaffAccount', res);
    });

    it('AC-F-013 / BDD-009: Vet.Ivan і vet.ivan не можуть належати різним обліковим записам', async () => {
      await createPendingStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await createStaffAccount(t, admin.token, 'Vet.Ivan', 'administrator');
      expect(res.statusCode).toBe(409);
      assertContractResponse('createStaffAccount', res);
    });

    it('AC-F-013: одночасне створення однакового логіна дає один обліковий запис', async () => {
      const results = await Promise.all([
        createStaffAccount(t, admin.token, 'vet.race', 'veterinarian'),
        createStaffAccount(t, admin.token, 'VET.RACE', 'veterinarian'),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    });

    it('AC-F-013: регістр логіна не впливає на вхід', async () => {
      await createActiveStaff(t, admin.token, 'Vet.Ivan', 'veterinarian');
      const res = await loginStaff(t, 'vet.ivan', STAFF_PASSWORD);
      expect(res.statusCode).toBe(200);
      assertContractResponse('createStaffSession', res);
    });
  });

  describe('REQ-F-018 розділення облікових записів і ролей', () => {
    it('AC-F-018: роль наявного облікового запису не змінюється', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await t.app.inject({
        method: 'PATCH',
        url: `/staff-accounts/${vet.id}`,
        headers: bearer(admin.token),
        payload: { blocked: false, role: 'administrator' },
      });
      expect(res.statusCode).toBe(400);
      const after = await t.app.inject({ method: 'GET', url: `/staff-accounts/${vet.id}`, headers: bearer(admin.token) });
      expect(after.json().role).toBe('veterinarian');
    });

    it('AC-F-018 / BDD-009: для іншої ролі створюється окремий обліковий запис з окремим входом', async () => {
      const asVet = await createActiveStaff(t, admin.token, 'ivan.vet', 'veterinarian');
      const asAdmin = await createActiveStaff(t, admin.token, 'ivan.admin', 'administrator');
      expect(asVet.id).not.toBe(asAdmin.id);
      expect((await t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(asVet.token) })).json().role).toBe('veterinarian');
      expect((await createStaffAccount(t, asVet.token, 'x.vet', 'veterinarian')).statusCode).toBe(403);
    });
  });

  describe('REQ-F-077 перегляд облікових записів працівників', () => {
    it('AC-F-077: адміністратор отримує список без паролів і посилань', async () => {
      await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      await createPendingStaff(t, admin.token, 'vet.new', 'veterinarian');
      const res = await t.app.inject({ method: 'GET', url: '/staff-accounts', headers: bearer(admin.token) });
      expect(res.statusCode).toBe(200);
      assertContractResponse('listStaffAccounts', res);
      const items = res.json().items as Record<string, unknown>[];
      expect(items.map((i) => i['login']).sort()).toEqual(['admin.first', 'vet.ivan', 'vet.new']);
      for (const item of items) expect(Object.keys(item).sort()).toEqual(['blocked', 'id', 'login', 'role']);
    });

    it('AC-F-077: список фільтрується за роллю та станом блокування', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      await createPendingStaff(t, admin.token, 'vet.new', 'veterinarian');
      await t.app.inject({ method: 'PATCH', url: `/staff-accounts/${vet.id}`, headers: bearer(admin.token), payload: { blocked: true } });
      const vets = await t.app.inject({ method: 'GET', url: '/staff-accounts?role=veterinarian', headers: bearer(admin.token) });
      expect(vets.json().items.map((i: { login: string }) => i.login).sort()).toEqual(['vet.ivan', 'vet.new']);
      const blocked = await t.app.inject({ method: 'GET', url: '/staff-accounts?blocked=true', headers: bearer(admin.token) });
      expect(blocked.json().items.map((i: { login: string }) => i.login)).toEqual(['vet.ivan']);
    });

    it('AC-F-077: ветеринар отримує власний запис, а чужий — 403', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const own = await t.app.inject({ method: 'GET', url: `/staff-accounts/${vet.id}`, headers: bearer(vet.token) });
      expect(own.statusCode).toBe(200);
      assertContractResponse('getStaffAccount', own);
      const foreign = await t.app.inject({ method: 'GET', url: `/staff-accounts/${admin.id}`, headers: bearer(vet.token) });
      expect(foreign.statusCode).toBe(403);
      assertContractResponse('getStaffAccount', foreign);
      const list = await t.app.inject({ method: 'GET', url: '/staff-accounts', headers: bearer(vet.token) });
      expect(list.statusCode).toBe(403);
    });

    it('AC-F-077: неіснуючий запис — 404', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/staff-accounts/no-such-staff', headers: bearer(admin.token) });
      expect(res.statusCode).toBe(404);
      assertContractResponse('getStaffAccount', res);
    });
  });

  describe('REQ-F-078, REQ-F-086 видалення помилково створеного облікового запису', () => {
    const deletionTrail = async () =>
      (await sql<Record<string, unknown>>`SELECT * FROM deletion_trail ORDER BY deleted_at`.execute(testDb())).rows;
    const remove = (id: string, token: string, reason?: string) =>
      t.app.inject({
        method: 'DELETE',
        url: `/staff-accounts/${id}${reason === undefined ? '' : `?reason=${encodeURIComponent(reason)}`}`,
        headers: bearer(token),
      });

    it('AC-F-078 / BDD-055: неактивований запис без даних видаляється, логін стає вільним, посилання недійсне', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivna', 'veterinarian');
      const link = (await issuePasswordLink(t, admin.token, id)).json().token as string;
      const res = await remove(id, admin.token, 'Описка в логіні');
      expect(res.statusCode).toBe(204);
      assertContractResponse('deleteStaffAccount', res);
      expect((await t.app.inject({ method: 'GET', url: `/staff-accounts/${id}`, headers: bearer(admin.token) })).statusCode).toBe(404);
      expect((await setStaffPassword(t, link, STAFF_PASSWORD)).statusCode).toBe(410);
      expect((await createStaffAccount(t, admin.token, 'vet.ivna', 'veterinarian')).statusCode).toBe(201);
    });

    it('AC-F-086: успішне видалення залишає слід із типом, ідентифікатором, автором, часом і причиною', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivna', 'veterinarian');
      await remove(id, admin.token, 'Описка в логіні');
      const trail = await deletionTrail();
      expect(trail).toHaveLength(1);
      expect(trail[0]).toMatchObject({ object_type: 'staff_account', object_id: id, author_id: admin.id, reason: 'Описка в логіні' });
      expect(new Date(trail[0]?.['deleted_at'] as string).toISOString()).toBe('2026-12-21T08:00:00.000Z');
      expect(JSON.stringify(trail)).not.toContain('vet.ivna');
    });

    it('AC-F-078 / BDD-055: власний запис видалити не можна (409), сліду немає', async () => {
      const res = await remove(admin.id, admin.token, 'Спроба видалити себе');
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('deletion_blocked');
      assertContractResponse('deleteStaffAccount', res);
      expect(await deletionTrail()).toEqual([]);
    });

    it('AC-F-078: запис зі встановленим паролем не видаляється (409 з переліком перешкод)', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const res = await remove(vet.id, admin.token, 'Помилка');
      expect(res.statusCode).toBe(409);
      expect(res.json().details.blockingRelations).toContain('password');
      assertContractResponse('deleteStaffAccount', res);
      expect(await deletionTrail()).toEqual([]);
    });

    it('AC-F-078: без причини запит відхиляється (400)', async () => {
      const id = await createPendingStaff(t, admin.token, 'vet.ivna', 'veterinarian');
      const res = await remove(id, admin.token);
      expect(res.statusCode).toBe(400);
      assertContractResponse('deleteStaffAccount', res);
    });

    it('AC-F-078: ветеринар не видаляє облікові записи (403); неіснуючий запис — 404', async () => {
      const vet = await createActiveStaff(t, admin.token, 'vet.ivan', 'veterinarian');
      const id = await createPendingStaff(t, admin.token, 'vet.ivna', 'veterinarian');
      expect((await remove(id, vet.token, 'Помилка')).statusCode).toBe(403);
      const missing = await remove('no-such-staff', admin.token, 'Помилка');
      expect(missing.statusCode).toBe(404);
      assertContractResponse('deleteStaffAccount', missing);
    });
  });
});
