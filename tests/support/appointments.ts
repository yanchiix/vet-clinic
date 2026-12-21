import { Temporal } from '@js-temporal/polyfill';
import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { assertContractResponse } from './contract.ts';
import { bearer } from './staff.ts';

/** Допоміжні дії з розкладом і прийомами через публічний API (F04). */
type Payload = Record<string, unknown>;

export const TIME_ZONE = 'Europe/Kyiv';
export const WORKDAY: [string, string][] = [['09:00', '13:00'], ['14:00', '18:00']];

/** Момент (UTC, ISO) місцевого часу клініки: `at('2026-12-22', '10:00')`. */
export const at = (date: string, hm: string): string => Temporal.PlainDateTime.from(`${date}T${hm}`).toZonedDateTime(TIME_ZONE).toInstant().toString();

/** Той самий момент у нормалізованому вигляді `…:00.000Z` (як `slotStarts`). */
export const utc = (date: string, hm: string): string => new Date(at(date, hm)).toISOString();

/** Той самий момент незалежно від запису зсуву. */
export const ms = (value: string): number => new Date(value).getTime();

/** Місцевий час клініки (`HH:mm`) для моменту. */
export const localTime = (value: string): string => Temporal.Instant.from(new Date(value).toISOString()).toZonedDateTimeISO(TIME_ZONE).toPlainTime().toString().slice(0, 5);

const send = (t: TestApp, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, token?: string, payload?: Payload) =>
  t.app.inject({ method, url, ...(token ? { headers: bearer(token) } : {}), ...(payload ? { payload } : {}) });

const intervals = (list: readonly (readonly [string, string])[]) => ({ intervals: list.map(([start, end]) => ({ start, end })) });

export const setSchedule = (t: TestApp, token: string | undefined, staffId: string, date: string, list: readonly (readonly [string, string])[]) =>
  send(t, 'PUT', `/staff-schedules/${staffId}/${date}`, token, intervals(list));
export const getSchedule = (t: TestApp, token: string | undefined, staffId: string, date: string) => send(t, 'GET', `/staff-schedules/${staffId}/${date}`, token);
export const deleteSchedule = (t: TestApp, token: string | undefined, staffId: string, date: string) => send(t, 'DELETE', `/staff-schedules/${staffId}/${date}`, token);
export const listSlots = (t: TestApp, token: string | undefined, query: string) => send(t, 'GET', `/appointment-slots?${query}`, token);

export interface BookingInput {
  clientId: string;
  petId: string;
  veterinarianId: string;
  startsAt: string;
  idempotencyKey?: string;
  extra?: Payload;
}

let keyCounter = 0;
export const newKey = () => `ключ-${(keyCounter += 1)}`;

export const book = (t: TestApp, token: string | undefined, input: BookingInput) =>
  send(t, 'POST', '/appointments', token, {
    clientId: input.clientId,
    petId: input.petId,
    veterinarianId: input.veterinarianId,
    startsAt: input.startsAt,
    idempotencyKey: input.idempotencyKey ?? newKey(),
    ...input.extra,
  });
export const getAppointment = (t: TestApp, token: string | undefined, id: string) => send(t, 'GET', `/appointments/${id}`, token);
export const listAppointments = (t: TestApp, token: string | undefined, query = '') => send(t, 'GET', `/appointments${query ? `?${query}` : ''}`, token);
export const reschedule = (t: TestApp, token: string | undefined, id: string, veterinarianId: string, startsAt: string) =>
  send(t, 'PATCH', `/appointments/${id}`, token, { veterinarianId, startsAt });
export const cancel = (t: TestApp, token: string | undefined, id: string) => send(t, 'POST', `/appointments/${id}/cancellation`, token);
export const deleteAppointment = (t: TestApp, token: string | undefined, id: string, reason?: string) =>
  send(t, 'DELETE', `/appointments/${id}${reason === undefined ? '' : `?reason=${encodeURIComponent(reason)}`}`, token);

/** Розклад на дату; за замовчуванням 09:00–13:00 і 14:00–18:00. */
export async function seedSchedule(t: TestApp, adminToken: string, vetId: string, date: string, list: readonly (readonly [string, string])[] = WORKDAY) {
  const res = await setSchedule(t, adminToken, vetId, date, list);
  expect(res.statusCode, `setStaffScheduleForDate: ${res.body}`).toBe(200);
  assertContractResponse('setStaffScheduleForDate', res);
}

/** Підтверджений прийом; повертає його ідентифікатор. */
export async function seedAppointment(t: TestApp, token: string, input: BookingInput): Promise<string> {
  const res = await book(t, token, input);
  expect(res.statusCode, `createAppointment: ${res.body}`).toBe(201);
  assertContractResponse('createAppointment', res);
  return res.json().id as string;
}

/** Початки доступних слотів (UTC, ISO) лікаря на дату. */
export async function slotStarts(t: TestApp, token: string, date: string, vetId?: string): Promise<string[]> {
  const res = await listSlots(t, token, `date=${date}${vetId ? `&veterinarianId=${vetId}` : ''}`);
  expect(res.statusCode, `listAppointmentSlots: ${res.body}`).toBe(200);
  return (res.json().items as { startsAt: string }[]).map((s) => new Date(s.startsAt).toISOString());
}
