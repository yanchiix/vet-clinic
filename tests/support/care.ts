import { sql } from 'kysely';
import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { testDb } from './db.ts';
import { bearer } from './staff.ts';

/** Допоміжні дії з рекомендаціями й направленнями через публічний API (F06). */
type Payload = Record<string, unknown>;

const send = (t: TestApp, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, token?: string, payload?: Payload) =>
  t.app.inject({ method, url, ...(token ? { headers: bearer(token) } : {}), ...(payload ? { payload } : {}) });

const withReason = (url: string, reason?: string) => `${url}${reason === undefined ? '' : `?reason=${encodeURIComponent(reason)}`}`;

export const createRecommendation = (t: TestApp, token: string | undefined, payload: Payload) => send(t, 'POST', '/recommendations', token, payload);
export const listPetRecommendations = (t: TestApp, token: string | undefined, petId: string) => send(t, 'GET', `/pets/${petId}/recommendations`, token);
export const getRecommendation = (t: TestApp, token: string | undefined, id: string) => send(t, 'GET', `/recommendations/${id}`, token);
export const reviseRecommendation = (t: TestApp, token: string | undefined, id: string, payload: Payload) => send(t, 'PATCH', `/recommendations/${id}`, token, payload);
export const cancelRecommendation = (t: TestApp, token: string | undefined, id: string, payload: Payload = { reason: 'Рекомендація втратила актуальність' }) =>
  send(t, 'POST', `/recommendations/${id}/cancellation`, token, payload);
export const deleteRecommendation = (t: TestApp, token: string | undefined, id: string, reason?: string) => send(t, 'DELETE', withReason(`/recommendations/${id}`, reason), token);
export const waitingList = (t: TestApp, token: string | undefined) => send(t, 'GET', '/recommendations', token);

export const createReferral = (t: TestApp, token: string | undefined, petId: string, payload: Payload) => send(t, 'POST', `/pets/${petId}/referrals`, token, payload);
export const listReferrals = (t: TestApp, token: string | undefined, petId: string) => send(t, 'GET', `/pets/${petId}/referrals`, token);
export const getReferral = (t: TestApp, token: string | undefined, id: string) => send(t, 'GET', `/referrals/${id}`, token);
export const reviseReferral = (t: TestApp, token: string | undefined, id: string, payload: Payload) => send(t, 'PATCH', `/referrals/${id}`, token, payload);
export const annulReferral = (t: TestApp, token: string | undefined, id: string, reason?: string) => send(t, 'DELETE', withReason(`/referrals/${id}`, reason), token);

export const CLINICAL = { format: 'У клініці', recommendationText: 'Повторний огляд', bookingGuidance: 'Записатися протягом тижня' } as const;
export const HOME = { format: 'Вдома', recommendationText: 'Спостерігати за апетитом', homeInstruction: 'Давати воду у вільному доступі' } as const;
export const REFERRAL = { issuedDate: '2026-09-20', prescribed: 'УЗД черевної порожнини', direction: 'обстеження' } as const;

/** Клінічна рекомендація з конкретною датою. */
export const clinicalOn = (petId: string, recommendedDate: string, extra: Payload = {}): Payload => ({ petId, ...CLINICAL, recommendedDate, ...extra });
/** Клінічна рекомендація зі строком у днях від явно обраної підстави. */
export const clinicalRelative = (petId: string, dateBasis: { type: 'appointment' | 'performedProcedure'; id: string }, relativeDays: unknown, extra: Payload = {}): Payload => ({
  petId,
  ...CLINICAL,
  dateBasis,
  relativeDays,
  ...extra,
});
/** Домашня рекомендація з інструкцією й датою. */
export const homeOn = (petId: string, recommendedDate: string, extra: Payload = {}): Payload => ({ petId, ...HOME, recommendedDate, ...extra });

export interface RecommendationView {
  id: string;
  petId: string;
  authorId: string;
  format: string;
  recommendationText: string;
  bookingGuidance?: string;
  recommendedDate: string;
  relativeDays?: number;
  dateBasis?: { type: string; id: string };
  homeInstruction?: string;
  canceled: boolean;
  cancellationReason?: string;
  createdAt: string;
  versions: { reason: string; createdAt: string; format: string; recommendationText: string; recommendedDate: string; bookingGuidance?: string; relativeDays?: number; homeInstruction?: string }[];
}

/** Створена рекомендація (очікується 201). */
export async function seedRecommendation(t: TestApp, token: string, payload: Payload): Promise<RecommendationView> {
  const res = await createRecommendation(t, token, payload);
  expect(res.statusCode, `createRecommendation: ${res.body}`).toBe(201);
  assertContractResponse('createRecommendation', res);
  return res.json() as RecommendationView;
}

/** Створене направлення (очікується 201). */
export async function seedReferral(t: TestApp, token: string, petId: string, payload: Payload = REFERRAL) {
  const res = await createReferral(t, token, petId, payload);
  expect(res.statusCode, `createReferral: ${res.body}`).toBe(201);
  assertContractResponse('createReferral', res);
  return res.json() as { id: string; petId: string; veterinarianId: string; annulled: boolean };
}

/** Календарна дата через n днів (незалежно від реалізації). */
export const plusDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Статуси «Проведений», «Неявка» та їх виправлення — F08; до нього стан задається прямим оновленням БД. */
export async function setAppointmentStatus(appointmentId: string, status: 'Підтверджено' | 'Проведений' | 'Неявка' | 'Скасований'): Promise<void> {
  await sql`UPDATE appointment SET status = ${status} WHERE id = ${appointmentId}`.execute(testDb());
}
