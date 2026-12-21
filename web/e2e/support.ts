import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const ADMIN = { login: 'admin.e2e', password: 'e2e-пароль-адміністратора-1' };
export const PASSWORD = 'e2e-довгий-пароль-123';

export async function resetBackend(request: APIRequestContext) {
  const res = await request.post('/__test/reset');
  expect(res.ok()).toBe(true);
}

/** Токен адміністратора для підготовки даних через API (лише в тестах). */
export async function adminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post('/auth/staff-sessions', { data: { login: ADMIN.login, password: ADMIN.password } });
  expect(res.status()).toBe(200);
  return (await res.json()).accessToken as string;
}

export async function signInStaff(page: Page, login: string, password: string) {
  await page.goto('/staff/login');
  await page.getByLabel('Логін').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Увійти' }).click();
}

export async function signInClient(page: Page, phone: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Телефон').fill(phone);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Увійти' }).click();
}

export async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

export function futureDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(d);
}
