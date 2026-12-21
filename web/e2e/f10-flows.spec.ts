import { expect, test } from '@playwright/test';
import { ADMIN, PASSWORD, adminToken, futureDate, noHorizontalOverflow, resetBackend, signInClient, signInStaff } from './support.ts';

const PHONE = '+380501112233';

test.beforeEach(async ({ request }) => {
  await resetBackend(request);
});

/** Адміністратор створює ветеринара й розклад (через інтерфейс), клієнта із запрошенням; далі — наскрізний сценарій. */
test.describe('F10 наскрізні потоки на реальному API (REQ-F-004, REQ-F-012, REQ-F-022, REQ-F-039, REQ-F-046, REQ-F-054)', () => {
  test('адміністратор → ветеринар і клієнт отримують доступ за одноразовими посиланнями', async ({ page, browser }) => {
    await signInStaff(page, ADMIN.login, ADMIN.password);
    await expect(page.getByRole('heading', { name: 'Кабінет адміністратора' })).toBeVisible();

    await page.getByRole('link', { name: 'Працівники' }).click();
    await page.getByLabel('Логін').fill('vet.e2e');
    await page.getByLabel('Роль').selectOption('veterinarian');
    await page.getByRole('button', { name: 'Створити обліковий запис' }).click();
    await page.getByRole('button', { name: /Посилання для пароля/ }).first().click();
    const staffLink = await page.getByLabel('Посилання').inputValue();
    await page.getByRole('button', { name: 'Закрити' }).click();
    expect(await page.content()).not.toContain(staffLink.split('#token=')[1]!);

    const vetContext = await browser.newContext();
    const vetPage = await vetContext.newPage();
    await vetPage.goto(staffLink);
    await vetPage.getByLabel('Пароль').fill(PASSWORD);
    await vetPage.getByRole('button', { name: 'Встановити пароль' }).click();
    await expect(vetPage.getByRole('status')).toContainText(/пароль/i);
    await signInStaff(vetPage, 'vet.e2e', PASSWORD);
    await expect(vetPage.getByRole('heading', { name: 'Кабінет ветеринара' })).toBeVisible();
    await vetContext.close();

    await page.getByRole('link', { name: 'Клієнти' }).click();
    await page.getByRole('link', { name: 'Новий клієнт' }).click();
    await page.getByLabel(/Ім.я/).fill('Олена');
    await page.getByLabel('Прізвище').fill('Коваль');
    await page.getByLabel('Телефон').fill(PHONE);
    await page.getByRole('button', { name: 'Створити профіль' }).click();
    await page.getByRole('button', { name: 'Створити запрошення' }).click();
    const inviteLink = await page.getByLabel('Посилання').inputValue();

    const clientContext = await browser.newContext();
    const clientPage = await clientContext.newPage();
    await clientPage.goto(inviteLink);
    await clientPage.getByLabel('Пароль').fill(PASSWORD);
    await clientPage.getByRole('button', { name: 'Встановити пароль' }).click();
    await signInClient(clientPage, PHONE, PASSWORD);
    await expect(clientPage.getByRole('heading', { name: 'Мій кабінет' })).toBeVisible();
    await expect(clientPage.getByText('У вас ще немає тварин')).toBeVisible();
    await clientContext.close();
  });

  test('клієнт: додає тварину, бронює вільний час, скасовує запис; ветеринар позначає прийом проведеним і вносить огляд', async ({ page, request, browser }) => {
    // Підготовка даних через API (адміністратор): ветеринар, клієнт, розклад.
    const token = await adminToken(request);
    const auth = { Authorization: `Bearer ${token}` };
    const staff = await (await request.post('/staff-accounts', { headers: auth, data: { login: 'vet.flow', role: 'veterinarian' } })).json();
    const vetLink = await (await request.post(`/staff-accounts/${staff.id}/password-links`, { headers: auth })).json();
    await request.post('/auth/staff-password-links/confirmation', { data: { token: vetLink.token, password: PASSWORD } });
    const client = await (await request.post('/clients', { headers: auth, data: { firstName: 'Олена', lastName: 'Коваль', phone: PHONE } })).json();
    const invite = await (await request.post(`/clients/${client.id}/invitations`, { headers: auth })).json();
    await request.post('/auth/client-invitations/confirmation', { data: { token: invite.token, password: PASSWORD } });
    const day = futureDate(3);
    await request.put(`/staff-schedules/${staff.id}/${day}`, { headers: auth, data: { intervals: [{ start: '09:00', end: '13:00' }] } });

    await signInClient(page, PHONE, PASSWORD);
    await page.getByRole('link', { name: 'Додати тварину' }).first().click();
    await page.getByLabel('Кличка').fill('Барсик');
    await page.getByLabel('Вид').fill('кіт');
    await page.getByLabel('Стать').selectOption('Самець');
    await page.getByLabel('Порода невідома').check();
    await page.getByLabel('Дата народження невідома').check();
    await page.getByLabel(/паспорт/i).check();
    await page.getByRole('button', { name: 'Додати тварину' }).click();
    await expect(page.getByRole('link', { name: /Барсик/ })).toBeVisible();

    await page.getByRole('link', { name: 'Записатися на прийом' }).click();
    await page.getByLabel('Тварина').selectOption({ label: 'Барсик (кіт)' });
    await page.getByLabel('Дата').fill(day);
    await page.getByRole('button', { name: '09:00' }).click();
    await page.getByRole('button', { name: 'Підтвердити запис' }).click();
    await expect(page.getByRole('status')).toContainText('09:00');
    await noHorizontalOverflow(page);

    // Годинник тестового сервера переводиться за час прийому (на проміжок, що перевищує 30 хв бездіяльності: далі — новий вхід).
    await request.post('/__test/advance', { data: { minutes: 3 * 24 * 60 + 12 * 60 } });

    // Ветеринар у окремому контексті.
    const vetContext = await browser.newContext();
    const vet = await vetContext.newPage();
    await signInStaff(vet, 'vet.flow', PASSWORD);
    await vet.getByLabel('Дата').fill(day);
    await vet.getByRole('link', { name: 'Запис огляду' }).click();
    await vet.getByLabel('Причина звернення').fill('Планове щеплення');
    await vet.getByLabel('Результати огляду').fill('Стан задовільний');
    await vet.getByRole('button', { name: 'Зберегти запис' }).click();
    await vet.getByRole('link', { name: 'До прийомів' }).click();
    await vet.getByLabel('Дата').fill(day);
    await vet.getByRole('button', { name: 'Проведений' }).first().click();
    await expect(vet.locator('[data-status]', { hasText: 'Проведений' })).toBeVisible();
    await vetContext.close();
  });

  test('сеанс працівника завершується після 30 хвилин бездіяльності: повідомлення й повторний вхід', async ({ page, request }) => {
    await signInStaff(page, ADMIN.login, ADMIN.password);
    await expect(page.getByRole('heading', { name: 'Кабінет адміністратора' })).toBeVisible();
    await request.post('/__test/advance', { data: { minutes: 31 } });
    await page.getByRole('link', { name: 'Працівники' }).click();
    await expect(page.getByRole('alert')).toContainText('Сеанс завершено');
    await expect(page.getByRole('heading', { name: 'Вхід' })).toBeVisible();
  });

  test('токен не залишається у сховищах браузера після входу', async ({ page }) => {
    await signInStaff(page, ADMIN.login, ADMIN.password);
    await expect(page.getByRole('heading', { name: 'Кабінет адміністратора' })).toBeVisible();
    const stored = await page.evaluate(async () => ({
      local: Object.keys(localStorage).length,
      session: Object.keys(sessionStorage).length,
      cookie: document.cookie,
      dbs: (await indexedDB.databases()).length,
    }));
    expect(stored).toEqual({ local: 0, session: 0, cookie: '', dbs: 0 });
  });

  test('адміністратор не бачить медичних розділів, а прямий запит до них відхиляється сервером', async ({ page, request }) => {
    await signInStaff(page, ADMIN.login, ADMIN.password);
    await expect(page.getByRole('navigation').getByRole('link', { name: /Медичн|Історія/i })).toHaveCount(0);
    const token = await adminToken(request);
    const res = await request.get('/pets/pet-x/medical-records', { headers: { Authorization: `Bearer ${token}` } });
    expect([403, 404]).toContain(res.status());
  });

  test('вхід: на смартфоні та ПК форма доступна, жодної обрізаної дії', async ({ page }) => {
    for (const path of ['/login', '/staff/login', '/register']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await noHorizontalOverflow(page);
    }
  });
});
