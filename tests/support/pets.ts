import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { bearer } from './staff.ts';

/** Допоміжні дії з картками тварин через публічний API (F03). */
export const CHIP = '001234567890123';
export const OTHER_CHIP = '900108000000123';

export const basePet = { name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, birthUnknown: true } as const;

type Payload = Record<string, unknown>;

const send = (t: TestApp, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, token?: string, payload?: Payload) =>
  t.app.inject({
    method,
    url,
    ...(token ? { headers: bearer(token) } : {}),
    ...(payload ? { payload } : {}),
  });

/** Клієнтське створення: підтвердження наявності паспорта додається за замовчуванням. */
export const createPetAsClient = (t: TestApp, token: string, pet: Payload = {}) =>
  send(t, 'POST', '/pets', token, { ...basePet, passportAvailableConfirmed: true, ...pet });

/** Створення працівником зі слів власника (clientId обов’язковий). */
export const createPetAsStaff = (t: TestApp, token: string, clientId: string, pet: Payload = {}) =>
  send(t, 'POST', '/pets', token, { ...basePet, clientId, ...pet });

export const getPet = (t: TestApp, token: string | undefined, petId: string) => send(t, 'GET', `/pets/${petId}`, token);

export const patchPet = (t: TestApp, token: string | undefined, petId: string, payload: Payload) =>
  send(t, 'PATCH', `/pets/${petId}`, token, payload);

export const verifyPet = (t: TestApp, token: string | undefined, petId: string, payload: Payload) =>
  send(t, 'POST', `/pets/${petId}/verification`, token, payload);

export const deletePet = (t: TestApp, token: string | undefined, petId: string, reason?: string) =>
  send(t, 'DELETE', `/pets/${petId}${reason === undefined ? '' : `?reason=${encodeURIComponent(reason)}`}`, token);

export const submitProposal = (t: TestApp, token: string | undefined, petId: string, proposedData: Payload) =>
  send(t, 'POST', `/pets/${petId}/change-proposals`, token, { proposedData });

export const listProposals = (t: TestApp, token: string | undefined, petId: string, pending?: boolean) =>
  send(t, 'GET', `/pets/${petId}/change-proposals${pending === undefined ? '' : `?pending=${pending}`}`, token);

export const getProposal = (t: TestApp, token: string | undefined, petId: string, proposalId: string) =>
  send(t, 'GET', `/pets/${petId}/change-proposals/${proposalId}`, token);

export const editProposal = (t: TestApp, token: string | undefined, petId: string, proposalId: string, proposedData: Payload) =>
  send(t, 'PATCH', `/pets/${petId}/change-proposals/${proposalId}`, token, { proposedData });

export const withdrawProposal = (t: TestApp, token: string | undefined, petId: string, proposalId: string) =>
  send(t, 'DELETE', `/pets/${petId}/change-proposals/${proposalId}`, token);

export const approveProposal = (t: TestApp, token: string | undefined, petId: string, proposalId: string) =>
  send(t, 'POST', `/pets/${petId}/change-proposals/${proposalId}/decision`, token, { decision: 'approved' });

export const rejectProposal = (t: TestApp, token: string | undefined, petId: string, proposalId: string, reason?: string) =>
  send(t, 'POST', `/pets/${petId}/change-proposals/${proposalId}/decision`, token, {
    decision: 'rejected',
    ...(reason === undefined ? {} : { reason }),
  });

export const searchPets = (t: TestApp, token: string | undefined, query: string) => send(t, 'GET', `/pets?${query}`, token);

export const searchClients = (t: TestApp, token: string | undefined, query: string) => send(t, 'GET', `/clients/search?${query}`, token);

/** Картка, створена працівником (одразу підтверджена); повертає ідентифікатор. */
export async function seedConfirmedPet(t: TestApp, staffToken: string, clientId: string, pet: Payload = {}): Promise<string> {
  const res = await createPetAsStaff(t, staffToken, clientId, pet);
  expect(res.statusCode, `createPet (працівник): ${res.body}`).toBe(201);
  assertContractResponse('createPet', res);
  return res.json().id as string;
}

/** Картка, додана клієнтом (непідтверджена); повертає ідентифікатор. */
export async function seedUnconfirmedPet(t: TestApp, clientToken: string, pet: Payload = {}): Promise<string> {
  const res = await createPetAsClient(t, clientToken, pet);
  expect(res.statusCode, `createPet (клієнт): ${res.body}`).toBe(201);
  assertContractResponse('createPet', res);
  return res.json().id as string;
}

/** Нерозглянута пропозиція клієнта; повертає ідентифікатор пропозиції. */
export async function seedProposal(t: TestApp, clientToken: string, petId: string, proposedData: Payload): Promise<string> {
  const res = await submitProposal(t, clientToken, petId, proposedData);
  expect(res.statusCode, `createPetChangeProposal: ${res.body}`).toBe(201);
  assertContractResponse('createPetChangeProposal', res);
  return res.json().id as string;
}
