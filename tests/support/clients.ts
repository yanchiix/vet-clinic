import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { bearer } from './staff.ts';

/** Допоміжні дії клієнтської частини через публічний API (F02). */
export const CLIENT_PASSWORD = 'клієнтський пароль довгий 2026';

export interface ClientUser {
  id: string;
  phone: string;
  token: string;
  password: string;
}

const post = (t: TestApp, url: string, payload: unknown, token?: string) =>
  t.app.inject({ method: 'POST', url, payload: payload as object, ...(token ? { headers: bearer(token) } : {}) });

export const requestRegistrationCode = (t: TestApp, phone: string, names = { firstName: 'Олена', lastName: 'Коваль' }) =>
  post(t, '/auth/client-registrations', { ...names, phone });

export const confirmRegistration = (t: TestApp, phone: string, code: string, password = CLIENT_PASSWORD) =>
  post(t, '/auth/client-registrations/confirmation', { phone, code, password });

export const loginClient = (t: TestApp, phone: string, password = CLIENT_PASSWORD) =>
  post(t, '/auth/client-sessions', { phone, password });

export const createClientProfile = (t: TestApp, adminToken: string, profile: Record<string, unknown>) =>
  post(t, '/clients', profile, adminToken);

export const createInvitation = (t: TestApp, adminToken: string, clientId: string) =>
  t.app.inject({ method: 'POST', url: `/clients/${clientId}/invitations`, headers: bearer(adminToken) });

export const setPasswordFromInvitation = (t: TestApp, token: string, password = CLIENT_PASSWORD) =>
  post(t, '/auth/client-invitations/confirmation', { token, password });

export const requestPasswordReset = (t: TestApp, phone: string) => post(t, '/auth/client-password-resets', { phone });

export const confirmPasswordReset = (t: TestApp, phone: string, code: string, newPassword: string) =>
  post(t, '/auth/client-password-resets/confirmation', { phone, code, newPassword });

export const requestPhoneChangeCode = (t: TestApp, token: string, newPhone: string) =>
  post(t, '/auth/client-phone-changes/code-requests', { newPhone }, token);

export const changePhone = (t: TestApp, token: string, body: { currentPassword: string; newPhone: string; code: string }) =>
  post(t, '/auth/client-phone-changes', body, token);

export async function startClientSession(t: TestApp, phone: string, password = CLIENT_PASSWORD): Promise<string> {
  const res = await loginClient(t, phone, password);
  expect(res.statusCode, `createClientSession: ${res.body}`).toBe(200);
  return res.json().accessToken as string;
}

/** Самостійна реєстрація: код через імітацію SMS, підтвердження, вхід. */
export async function registerClient(t: TestApp, phone: string, password = CLIENT_PASSWORD): Promise<ClientUser> {
  const request = await requestRegistrationCode(t, phone);
  expect(request.statusCode, `requestClientRegistrationCode: ${request.body}`).toBe(202);
  const confirmed = await confirmRegistration(t, phone, t.sms.lastCode(phone), password);
  expect(confirmed.statusCode, `confirmClientRegistration: ${confirmed.body}`).toBe(201);
  return { id: confirmed.json().id as string, phone, token: await startClientSession(t, phone, password), password };
}

/** Профіль, створений адміністратором, без доступу для входу. */
export async function createPendingClient(t: TestApp, adminToken: string, phone: string, names = { firstName: 'Петро', lastName: 'Шевченко' }) {
  const res = await createClientProfile(t, adminToken, { ...names, phone });
  expect(res.statusCode, `createClientProfile: ${res.body}`).toBe(201);
  assertContractResponse('createClientProfile', res);
  return res.json().id as string;
}

/** Профіль, створений адміністратором; клієнт установив пароль за запрошенням і увійшов. */
export async function createInvitedClient(t: TestApp, adminToken: string, phone: string, password = CLIENT_PASSWORD): Promise<ClientUser> {
  const id = await createPendingClient(t, adminToken, phone);
  const invitation = await createInvitation(t, adminToken, id);
  expect(invitation.statusCode, `createClientInvitation: ${invitation.body}`).toBe(201);
  const set = await setPasswordFromInvitation(t, invitation.json().token, password);
  expect(set.statusCode, `setClientPasswordFromInvitation: ${set.body}`).toBe(204);
  return { id, phone, token: await startClientSession(t, phone, password), password };
}

export const getProfile = (t: TestApp, token: string, clientId: string) =>
  t.app.inject({ method: 'GET', url: `/clients/${clientId}`, headers: bearer(token) });

export const patchProfile = (t: TestApp, token: string, clientId: string, payload: Record<string, unknown>) =>
  t.app.inject({ method: 'PATCH', url: `/clients/${clientId}`, headers: bearer(token), payload });
