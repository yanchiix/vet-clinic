import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';
import { ADMIN, PASSWORD, futureDate, signInClient, signInStaff } from '../e2e/support.ts';
import { PHONE, json, seedDemo } from '../e2e/seed.ts';

const DUPLICATE_PHONE = '+380671234567';
const OUT = join(import.meta.dirname, '..', '..', 'docs', 'ui', 'screenshots');
async function shot(page: Page, name: string, full = true) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0));
  const original = page.viewportSize()!;
  // На вузькому екрані висота вікна дорівнює висоті сторінки: закріплена нижня навігація лишається внизу, а не посеред знімка.
  if (full && original.width < 500) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: original.width, height: Math.max(original.height, height) });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
  if (page.viewportSize()!.height !== original.height) await page.setViewportSize(original);
}

test('знімки для візуального приймання', async ({ browser, request }) => {
  mkdirSync(OUT, { recursive: true });
  const { tomorrow, pets, clientId } = await seedDemo(request);
  const token = async (login: string, password: string) => ({ Authorization: `Bearer ${(await json(await request.post('/auth/staff-sessions', { data: { login, password } }))).accessToken}` });
  const vet = await token('olena.vet', PASSWORD);
  await json(await request.post('/recommendations', { headers: vet, data: { petId: pets['Мурка'], format: 'Вдома', recommendationText: 'Спостерігати за апетитом', homeInstruction: 'Давати воду у вільному доступі', recommendedDate: futureDate(7) } }));
  await json(await request.post(`/pets/${pets['Мурка']}/referrals`, { headers: vet, data: { issuedDate: futureDate(-1), prescribed: 'УЗД черевної порожнини', direction: 'обстеження', institution: 'Центр діагностики' } }));
  // Дубль профілю тієї самої людини з власною карткою — для знімків об’єднання.
  const admin = await token(ADMIN.login, ADMIN.password);
  const duplicate = await json(await request.post('/clients', { headers: admin, data: { firstName: 'Олена', lastName: 'Коваль', phone: DUPLICATE_PHONE } }));
  await json(await request.post('/pets', { headers: admin, data: { clientId: duplicate.id, name: 'Рекс', species: 'собака', sex: 'Самець', breedUnknown: true, birthUnknown: true } }));
  void clientId;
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
    await adminPage.getByRole('link', { name: 'Клієнти' }).click();
    await adminPage.getByRole('link', { name: 'Об’єднати профілі' }).click();
    await adminPage.getByLabel('Телефон залишуваного профілю').fill(PHONE);
    await adminPage.getByRole('button', { name: 'Знайти залишуваний профіль' }).click();
    await adminPage.getByRole('button', { name: 'Обрати як залишуваний' }).click();
    await adminPage.getByLabel('Телефон профілю-дубля').fill(DUPLICATE_PHONE);
    await adminPage.getByRole('button', { name: 'Знайти профіль-дубль' }).click();
    await adminPage.getByRole('button', { name: 'Обрати як дубль' }).click();
    await adminPage.getByRole('button', { name: 'Переглянути наслідки' }).click();
    await adminPage.getByRole('region', { name: 'Наслідки об’єднання' }).waitFor();
    await adminPage.getByLabel('Причина об’єднання').fill('Одна людина, два профілі');
    await adminPage.getByRole('radio', { name: /Документ перевірено/ }).check();
    await shot(adminPage, `33-admin-merge-preview-${label}`);
    await adminPage.getByRole('button', { name: 'Об’єднати профілі' }).click();
    await adminPage.getByRole('dialog').waitFor();
    await shot(adminPage, `34-admin-merge-confirm-${label}`, false);
    await adminContext.close();
  }
});
