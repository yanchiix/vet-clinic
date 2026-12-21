import { expect } from 'vitest';
import { createFirstAdministrator } from '../../src/modules/staff/bootstrap.ts';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { testDb } from './db.ts';

/** Допоміжні дії через публічні інтерфейси: CLI початкового налаштування й API. */
export const STAFF_PASSWORD = 'робочий пароль працівника 2026';
export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export interface StaffUser {
  id: string;
  login: string;
  token: string;
  password: string;
}

export async function loginStaff(t: TestApp, login: string, password: string) {
  return t.app.inject({ method: 'POST', url: '/auth/staff-sessions', payload: { login, password } });
}

export async function setStaffPassword(t: TestApp, token: string, password: string) {
  return t.app.inject({ method: 'POST', url: '/auth/staff-password-links/confirmation', payload: { token, password } });
}

export async function issuePasswordLink(t: TestApp, adminToken: string, staffId: string) {
  return t.app.inject({ method: 'POST', url: `/staff-accounts/${staffId}/password-links`, headers: bearer(adminToken) });
}

export async function startSession(t: TestApp, login: string, password: string): Promise<string> {
  const res = await loginStaff(t, login, password);
  expect(res.statusCode, `createStaffSession: ${res.body}`).toBe(200);
  return res.json().accessToken as string;
}

/**
 * Перший адміністратор (початкове налаштування), який установлює пароль і входить.
 * Без перевірок: збій установлення пароля чи входу проявляється у твердженнях
 * самого тесту, а не спільною помилкою підготовки (token = '' без сеансу).
 */
export async function seedAdministrator(t: TestApp, login = 'admin.first'): Promise<StaffUser> {
  const first = await createFirstAdministrator({ db: testDb(), clock: t.clock }, login);
  await setStaffPassword(t, first.passwordLink.token, STAFF_PASSWORD);
  const session = await loginStaff(t, login, STAFF_PASSWORD);
  const token = session.statusCode === 200 ? (session.json().accessToken as string) : '';
  return { id: first.staffId, login, token, password: STAFF_PASSWORD };
}

export async function createStaffAccount(t: TestApp, adminToken: string, login: string, role: 'administrator' | 'veterinarian') {
  return t.app.inject({ method: 'POST', url: '/staff-accounts', headers: bearer(adminToken), payload: { login, role } });
}

/** Обліковий запис без пароля (щойно створений адміністратором). */
export async function createPendingStaff(t: TestApp, adminToken: string, login: string, role: 'administrator' | 'veterinarian') {
  const res = await createStaffAccount(t, adminToken, login, role);
  expect(res.statusCode, `createStaffAccount: ${res.body}`).toBe(201);
  assertContractResponse('createStaffAccount', res);
  return res.json().id as string;
}

/** Працівник, який установив пароль за посиланням і увійшов. */
export async function createActiveStaff(
  t: TestApp,
  adminToken: string,
  login: string,
  role: 'administrator' | 'veterinarian',
  password = STAFF_PASSWORD,
): Promise<StaffUser> {
  const id = await createPendingStaff(t, adminToken, login, role);
  const link = await issuePasswordLink(t, adminToken, id);
  expect(link.statusCode, `createStaffPasswordLink: ${link.body}`).toBe(201);
  const set = await setStaffPassword(t, link.json().token, password);
  expect(set.statusCode, `setStaffPasswordFromLink: ${set.body}`).toBe(204);
  return { id, login, token: await startSession(t, login, password), password };
}

export async function currentSession(t: TestApp, token: string) {
  return t.app.inject({ method: 'GET', url: '/auth/sessions/current', headers: bearer(token) });
}

export async function setBlocked(t: TestApp, adminToken: string, staffId: string, blocked: boolean) {
  return t.app.inject({ method: 'PATCH', url: `/staff-accounts/${staffId}`, headers: bearer(adminToken), payload: { blocked } });
}
