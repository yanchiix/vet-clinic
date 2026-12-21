import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { bearer, startSession, type StaffUser } from './staff.ts';

/** Допоміжні дії з позначками стану тварини (F07) і статусами прийомів (F08) через публічний API. */
type Payload = Record<string, unknown>;

const send = (t: TestApp, method: 'GET' | 'POST' | 'PATCH', url: string, token?: string, payload?: Payload) =>
  t.app.inject({ method, url, ...(token ? { headers: bearer(token) } : {}), ...(payload ? { payload } : {}) });

export const recordDeath = (t: TestApp, token: string | undefined, petId: string, body: Payload) => send(t, 'POST', `/pets/${petId}/deaths`, token, body);
export const recordClosure = (t: TestApp, token: string | undefined, petId: string, body: Payload) => send(t, 'POST', `/pets/${petId}/ownership-closures`, token, body);
export const correctDeath = (t: TestApp, token: string | undefined, petId: string, body: Payload) => send(t, 'POST', `/pets/${petId}/deaths/correction`, token, body);
export const correctClosure = (t: TestApp, token: string | undefined, petId: string, body: Payload) => send(t, 'POST', `/pets/${petId}/ownership-closures/correction`, token, body);

export const changeStatus = (t: TestApp, token: string | undefined, appointmentId: string, body: Payload) => send(t, 'PATCH', `/appointments/${appointmentId}/status`, token, body);

export type EventKind = 'death' | 'closure';
export const EVENTS: Record<EventKind, { record: typeof recordDeath; correct: typeof correctDeath; flag: 'deceased' | 'ownershipClosed'; operation: string; correction: string }> = {
  death: { record: recordDeath, correct: correctDeath, flag: 'deceased', operation: 'recordPetDeath', correction: 'correctPetDeath' },
  closure: { record: recordClosure, correct: correctClosure, flag: 'ownershipClosed', operation: 'recordOwnershipClosure', correction: 'correctOwnershipClosure' },
};

/** Зафіксована подія (очікується 201). */
export async function seedEvent(t: TestApp, kind: EventKind, token: string, petId: string, body: Payload) {
  const res = await EVENTS[kind].record(t, token, petId, body);
  expect(res.statusCode, `${EVENTS[kind].operation}: ${res.body}`).toBe(201);
  assertContractResponse(EVENTS[kind].operation, res);
  return res.json() as { id: string; eventDate: string; eventTime?: string; recordedAt: string; recordedBy: string; correctionHistory?: unknown[] };
}

/** Новий вхід працівника після зміни годинника: сеанс неактивний довше 30 хвилин закривається (REQ-NF-011). */
export async function relogin(t: TestApp, ...users: StaffUser[]): Promise<void> {
  for (const user of users) user.token = await startSession(t, user.login, user.password);
}
