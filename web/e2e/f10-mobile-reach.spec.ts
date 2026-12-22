import { test } from '@playwright/test';
import { ADMIN, PASSWORD, signInClient, signInStaff } from './support.ts';
import { PHONE, seedDemo } from './seed.ts';
import { expectReachable } from './reach.ts';

// REQ-NF-001, REQ-NF-002: на вузьких екранах жодна кнопка, посилання чи поле не опиняється під закріпленою
// нижньою навігацією або верхньою смугою ні в покої, ні при переході фокусом із прокручуванням.
const SIZES = [
  { width: 360, height: 640 },
  { width: 375, height: 812 },
] as const;

test.describe('доступність дій на мобільних екранах біля закріпленої навігації', () => {
  test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || !isMobile, 'перевіряється на мобільному профілі');

  for (const size of SIZES) {
    test(`усі дії досяжні при прокручуванні, ${size.width}×${size.height}`, async ({ browser, request }) => {
      const demo = await seedDemo(request);

      const clientContext = await browser.newContext({ viewport: size });
      const client = await clientContext.newPage();
      await signInClient(client, PHONE, PASSWORD);
      await client.getByRole('heading', { name: 'Мій кабінет' }).waitFor();
      await expectReachable(client, 'клієнт: кабінет');
      await client.goto(`/cabinet/pets/${demo.pets['Мурка']}`).catch(() => {});
      await client.getByRole('link', { name: 'Мурка' }).click().catch(() => {});
      await client.getByRole('link', { name: 'Додати тварину' }).first().click().catch(() => {});
      await expectReachable(client, 'клієнт: нова тварина (довга форма)');
      await clientContext.close();

      const vetContext = await browser.newContext({ viewport: size });
      const vet = await vetContext.newPage();
      await signInStaff(vet, 'olena.vet', PASSWORD);
      await vet.getByRole('heading', { name: 'Кабінет ветеринара' }).waitFor();
      await vet.getByLabel('Дата').fill(demo.tomorrow);
      await vet.getByRole('button', { name: 'Проведений' }).waitFor();
      await expectReachable(vet, 'ветеринар: прийоми');
      await vet.getByRole('link', { name: 'Пошук тварин' }).click();
      await expectReachable(vet, 'ветеринар: пошук');
      await vetContext.close();

      const adminContext = await browser.newContext({ viewport: size });
      const admin = await adminContext.newPage();
      await signInStaff(admin, ADMIN.login, ADMIN.password);
      await admin.getByRole('heading', { name: 'Кабінет адміністратора' }).waitFor();
      await expectReachable(admin, 'адміністратор: клієнти');
      await admin.getByRole('link', { name: 'Працівники' }).click();
      await admin.getByRole('heading', { name: 'Працівники', level: 1 }).waitFor();
      await expectReachable(admin, 'адміністратор: працівники (таблиця в стеку)');
      await admin.getByRole('link', { name: 'Прийоми' }).click();
      await admin.getByRole('link', { name: 'Новий запис' }).click();
      await expectReachable(admin, 'адміністратор: новий запис');
      await admin.getByRole('link', { name: 'Розклад' }).click();
      await admin.getByRole('heading', { name: 'Розклад', level: 1 }).waitFor();
      await admin.getByLabel('Ветеринар').waitFor();
      await expectReachable(admin, 'адміністратор: розклад');
      await adminContext.close();
    });
  }
});
