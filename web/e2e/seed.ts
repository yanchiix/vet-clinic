import type { APIRequestContext } from '@playwright/test';
import { ADMIN, PASSWORD, futureDate, resetBackend } from './support.ts';

/** Демонстраційні дані для знімків і перевірок інтерфейсу: клієнт із двома тваринами, ветеринар, прийоми й записи історії. */
export const PHONE = '+380501112233';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const json = async (res: Awaited<ReturnType<APIRequestContext['get']>>): Promise<any> => {
  if (!res.ok()) throw new Error(`${res.url()} → ${res.status()} ${await res.text()}`);
  return res.status() === 204 ? undefined : res.json();
};

export async function seedDemo(request: APIRequestContext) {
  await resetBackend(request);
  const admin = { Authorization: `Bearer ${(await json(await request.post('/auth/staff-sessions', { data: { login: ADMIN.login, password: ADMIN.password } }))).accessToken}` };
  const vet = await json(await request.post('/staff-accounts', { headers: admin, data: { login: 'olena.vet', role: 'veterinarian' } }));
  const link = await json(await request.post(`/staff-accounts/${vet.id}/password-links`, { headers: admin }));
  await json(await request.post('/auth/staff-password-links/confirmation', { data: { token: link.token, password: PASSWORD } }));
  await json(await request.post('/staff-accounts', { headers: admin, data: { login: 'petro.vet', role: 'veterinarian' } }));
  const client = await json(await request.post('/clients', { headers: admin, data: { firstName: 'Олена', lastName: 'Коваль', phone: PHONE } }));
  const invite = await json(await request.post(`/clients/${client.id}/invitations`, { headers: admin }));
  await json(await request.post('/auth/client-invitations/confirmation', { data: { token: invite.token, password: PASSWORD } }));
  const tomorrow = futureDate(1);
  const yesterday = futureDate(-1);
  for (const day of [tomorrow, yesterday]) await json(await request.put(`/staff-schedules/${vet.id}/${day}`, { headers: admin, data: { intervals: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }] } }));
  const clientAuth = { Authorization: `Bearer ${(await json(await request.post('/auth/client-sessions', { data: { phone: PHONE, password: PASSWORD } }))).accessToken}` };
  const pets: Record<string, string> = {};
  for (const [name, species, sex] of [['Мурка', 'кішка', 'Самка'], ['Барсик', 'собака', 'Самець']] as const) {
    const pet = await json(await request.post('/pets', { headers: clientAuth, data: { name, species, sex, breedUnknown: true, birthUnknown: true, passportAvailableConfirmed: true } }));
    pets[name] = pet.id;
  }
  const slots = await json(await request.get('/appointment-slots', { headers: clientAuth, params: { date: tomorrow } }));
  const slot = slots.items.find((s: { startsAt: string }) => s.startsAt.includes('T10:00')) ?? slots.items[0];
  await json(await request.post('/appointments', { headers: clientAuth, data: { clientId: client.id, petId: pets['Мурка'], veterinarianId: slot.veterinarianId, startsAt: slot.startsAt, idempotencyKey: 'screens-1' } }));
  // Історичний прийом (вчора), проведений, з записом огляду й результатом аналізу.
  const past = await json(await request.post('/appointments', { headers: admin, data: { clientId: client.id, petId: pets['Мурка'], veterinarianId: vet.id, startsAt: `${yesterday}T07:00:00Z`, historical: true, idempotencyKey: 'screens-2' } }));
  const vetAuth = { Authorization: `Bearer ${(await json(await request.post('/auth/staff-sessions', { data: { login: 'olena.vet', password: PASSWORD } }))).accessToken}` };
  await json(await request.post(`/appointments/${past.id}/medical-records`, { headers: vetAuth, data: { reasonForVisit: 'Планове щеплення та огляд', examinationResults: 'Загальний стан задовільний, температура в нормі.', diagnosis: 'Здорова', treatment: 'Вакцинація за графіком' } }));
  await json(await request.post(`/pets/${pets['Мурка']}/medical-records`, { headers: vetAuth, data: { recordType: 'аналіз', name: 'Загальний аналіз крові', performedDate: yesterday, conclusion: 'Показники в межах норми' } }));
  return { tomorrow, pets, clientId: client.id as string, vetId: vet.id as string };
}
