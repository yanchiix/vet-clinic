import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { expectReachable } from './reach.ts';
import { ADMIN, PASSWORD, adminToken, noHorizontalOverflow, resetBackend, signInStaff } from './support.ts';
import { json } from './seed.ts';

const KEPT_PHONE = '+380671234567';
const DUP_PHONE = '+380501112233';

/** Два профілі однієї людини (обидва з паролем) і по одній картці; дані готуються через API лише в тестах. */
async function seedPair(request: APIRequestContext) {
  await resetBackend(request);
  const admin = { Authorization: `Bearer ${await adminToken(request)}` };
  const profile = async (firstName: string, lastName: string, phone: string) => {
    const client = await json(await request.post('/clients', { headers: admin, data: { firstName, lastName, phone } }));
    const invite = await json(await request.post(`/clients/${client.id}/invitations`, { headers: admin }));
    await json(await request.post('/auth/client-invitations/confirmation', { data: { token: invite.token, password: PASSWORD } }));
    return client.id as string;
  };
  const keptId = await profile('Петро', 'Шевченко', KEPT_PHONE);
  const dupId = await profile('Петро', 'Шевченко-Дубль', DUP_PHONE);
  const pet = async (clientId: string, name: string, species: string) =>
    (await json(await request.post('/pets', { headers: admin, data: { clientId, name, species, sex: 'Самка', breedUnknown: true, birthUnknown: true } }))).id as string;
  return { admin, keptId, dupId, keptPet: await pet(keptId, 'Бобик', 'собака'), dupPet: await pet(dupId, 'Мурка', 'кішка') };
}

async function choose(page: Page) {
  await page.getByLabel('Телефон залишуваного профілю').fill(KEPT_PHONE);
  await page.getByRole('button', { name: 'Знайти залишуваний профіль' }).click();
  await page.getByRole('button', { name: 'Обрати як залишуваний' }).click();
  await page.getByLabel('Телефон профілю-дубля').fill(DUP_PHONE);
  await page.getByRole('button', { name: 'Знайти профіль-дубль' }).click();
  await page.getByRole('button', { name: 'Обрати як дубль' }).click();
  await page.getByRole('button', { name: 'Переглянути наслідки' }).click();
  await expect(page.getByRole('region', { name: 'Наслідки об’єднання' })).toBeVisible();
}

async function openMerge(page: Page) {
  await signInStaff(page, ADMIN.login, ADMIN.password);
  await page.getByRole('heading', { name: 'Кабінет адміністратора' }).waitFor();
  await page.getByRole('link', { name: 'Об’єднати профілі' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Об’єднання профілів/ })).toBeVisible();
}

const ownerOf = async (request: APIRequestContext, admin: Record<string, string>, petId: string) =>
  (await json(await request.get(`/pets/${petId}`, { headers: admin }))).currentOwnerId as string;

test.describe('F11 об’єднання профілів на реальному API (REQ-F-087, REQ-F-088, REQ-F-089, REQ-F-090)', () => {
  test('адміністратор об’єднує профілі: перегляд наслідків, підтвердження незворотної операції, результат', async ({ page, request }) => {
    const world = await seedPair(request);
    await openMerge(page);
    await choose(page);
    await expect(page.getByRole('region', { name: 'Наслідки об’єднання' })).toContainText('Мурка');
    await page.getByLabel('Причина об’єднання').fill('Одна людина, два профілі');
    await page.getByRole('radio', { name: /Документ перевірено/ }).check();
    await page.getByRole('button', { name: 'Об’єднати профілі' }).click();
    const dialog = page.getByRole('dialog', { name: /Підтвердження незворотного об’єднання/ });
    await expect(dialog).toContainText(/незворотн/);
    const confirm = dialog.getByRole('button', { name: 'Підтвердити об’єднання' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Розумію, що операція незворотна' }).check();
    await confirm.click();
    await expect(page.getByText(/Профілі об’єднано/)).toBeVisible();
    await noHorizontalOverflow(page);

    expect(await ownerOf(request, world.admin, world.dupPet)).toBe(world.keptId);
    expect(await ownerOf(request, world.admin, world.keptPet)).toBe(world.keptId);
    const archived = await json(await request.get(`/clients/${world.dupId}`, { headers: world.admin }));
    expect(archived).toMatchObject({ mergedInto: world.keptId });
    const login = await request.post('/auth/client-sessions', { data: { phone: DUP_PHONE, password: PASSWORD } });
    expect(login.status()).toBe(401);
  });

  test('негативний результат перевірки фіксується окремою дією без діалогу; профілі не об’єднуються', async ({ page, request }) => {
    const world = await seedPair(request);
    await openMerge(page);
    await choose(page);
    await page.getByLabel('Причина об’єднання').fill('Особу не підтверджено при зверненні');
    await page.getByRole('radio', { name: /Особу не підтверджено/ }).check();
    await expect(page.getByRole('button', { name: 'Об’єднати профілі' })).toBeDisabled();
    await page.getByRole('button', { name: 'Зафіксувати негативну перевірку' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText(/Об’єднання не виконано/);
    expect(await ownerOf(request, world.admin, world.dupPet)).toBe(world.dupId);
    const profile = await json(await request.get(`/clients/${world.dupId}`, { headers: world.admin }));
    expect(profile.mergedInto ?? null).toBeNull();
  });

  test('мобільний екран: усі дії екрана об’єднання досяжні при прокручуванні біля нижньої навігації', async ({ page, request, browserName, isMobile }) => {
    test.skip(browserName !== 'chromium' || !isMobile, 'перевіряється на мобільному профілі');
    for (const size of [{ width: 360, height: 640 }, { width: 375, height: 812 }]) {
      await seedPair(request);
      await page.setViewportSize(size);
      await openMerge(page);
      await choose(page);
      await page.getByLabel('Причина об’єднання').fill('Одна людина, два профілі');
      await page.getByRole('radio', { name: /Документ перевірено/ }).check();
      await expectReachable(page, `адміністратор: об’єднання профілів, ${size.width}×${size.height}`);
      await page.getByRole('button', { name: 'Об’єднати профілі' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('checkbox', { name: 'Розумію, що операція незворотна' }).check();
      await expect(dialog.getByRole('button', { name: 'Підтвердити об’єднання' })).toBeInViewport();
      await expect(dialog.getByRole('button', { name: 'Скасувати' })).toBeInViewport();
      await dialog.getByRole('button', { name: 'Скасувати' }).click();
      await page.context().clearCookies();
    }
  });
});
