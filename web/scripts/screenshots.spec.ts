import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN, PASSWORD, futureDate, resetBackend, signInClient, signInStaff } from '../e2e/support.ts';

const OUT = join(import.meta.dirname, '..', '..', 'var', 'screenshots');
const PHONE = '+380501112233';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Awaited<ReturnType<APIRequestContext['get']>>): Promise<any> => {
  if (!res.ok()) throw new Error(`${res.url()} → ${res.status()} ${await res.text()}`);
  return res.status() === 204 ? undefined : res.json();
};

async function seed(request: APIRequestContext) {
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
  return { tomorrow, pets };
}

async function shot(page: Page, name: string, full = true) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
}

test('знімки для візуального приймання', async ({ browser, request }) => {
  mkdirSync(OUT, { recursive: true });
  const { tomorrow, pets } = await seed(request);
  const sizes = { desktop: { width: 1280, height: 800 }, mobile: { width: 375, height: 812 } } as const;

  for (const [label, viewport] of Object.entries(sizes)) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
    const page = await context.newPage();
    await page.goto('/');
    await shot(page, `01-home-${label}`);
    await page.goto('/login');
    await shot(page, `02-login-${label}`);

    // Клієнт
    await signInClient(page, PHONE, PASSWORD);
    await page.getByRole('heading', { name: 'Мій кабінет' }).waitFor();
    await shot(page, `10-client-cabinet-${label}`);
    await page.getByRole('link', { name: 'Мурка' }).click();
    await page.getByRole('heading', { name: 'Мурка' }).waitFor();
    await shot(page, `11-client-pet-${label}`);
    await page.getByRole('link', { name: 'Записатися на прийом' }).click();
    await page.getByLabel('Тварина').selectOption({ label: 'Барсик (собака)' });
    await page.getByLabel('Дата').fill(tomorrow);
    await page.getByRole('button', { name: /^\d\d:\d\d$/ }).first().waitFor();
    await page.getByRole('button', { name: /^\d\d:\d\d$/ }).first().click();
    await shot(page, `12-client-booking-${label}`);
    await context.close();

    // Ветеринар
    const vetContext = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
    const vetPage = await vetContext.newPage();
    await signInStaff(vetPage, 'olena.vet', PASSWORD);
    await vetPage.getByRole('heading', { name: 'Кабінет ветеринара' }).waitFor();
    await vetPage.getByLabel('Дата').fill(tomorrow);
    await vetPage.getByText('10:00').waitFor();
    await shot(vetPage, `20-vet-cabinet-${label}`);
    await vetContext.close();

    // Адміністратор
    const adminContext = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
    const adminPage = await adminContext.newPage();
    await signInStaff(adminPage, ADMIN.login, ADMIN.password);
    await adminPage.getByRole('heading', { name: 'Кабінет адміністратора' }).waitFor();
    await adminPage.getByLabel('Телефон').fill(PHONE);
    await adminPage.getByRole('button', { name: 'Знайти' }).click();
    await adminPage.getByText('Коваль Олена').waitFor();
    await shot(adminPage, `30-admin-cabinet-${label}`);
    await adminPage.getByRole('link', { name: 'Працівники' }).click();
    await adminPage.getByRole('heading', { name: 'Працівники', level: 1 }).waitFor();
    await shot(adminPage, `31-admin-staff-${label}`);
    await adminPage.getByRole('link', { name: 'Розклад' }).click();
    await shot(adminPage, `32-admin-schedule-${label}`);
    await adminContext.close();
  }
  void pets;
});
