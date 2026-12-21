import { expect, test, type Page } from '@playwright/test';
import { ADMIN, PASSWORD, signInClient, signInStaff } from './support.ts';
import { PHONE, seedDemo } from './seed.ts';

// REQ-NF-001, REQ-NF-002: на вузьких екранах жодна кнопка, посилання чи поле не опиняється під закріпленою
// нижньою навігацією або верхньою смугою ні в покої, ні при переході фокусом із прокручуванням.
const SIZES = [
  { width: 360, height: 640 },
  { width: 375, height: 812 },
] as const;

interface Problem {
  what: string;
  why: string;
}

/** Послідовно фокусує кожен інтерактивний елемент сторінки (зі скролом) і перевіряє, що він видимий і досяжний для дотику. */
async function reachProblems(page: Page): Promise<{ checked: number; problems: Problem[] }> {
  return page.evaluate(() => {
    // Плавне прокручування асинхронне: для вимірювання вимикаємо його.
    document.documentElement.style.scrollBehavior = 'auto';
    const nav = document.querySelector('.cab-nav');
    const top = document.querySelector('.cab-brand');
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
    const topBottom = top ? top.getBoundingClientRect().bottom : 0;
    const selector = 'main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary';
    const problems: { what: string; why: string }[] = [];
    let checked = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      if (el.closest('[hidden], [aria-hidden=true]') || (el as HTMLButtonElement).disabled) continue;
      const style = getComputedStyle(el);
      const r0 = el.getBoundingClientRect();
      if (style.visibility === 'hidden' || style.display === 'none' || r0.width < 2 || r0.height < 2) continue;
      el.focus();
      const r = el.getBoundingClientRect();
      const label = `${el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') ?? el.textContent ?? el.getAttribute('name') ?? '').trim().slice(0, 40)}»`;
      checked += 1;
      if (r.bottom > navTop + 0.5) problems.push({ what: label, why: `нижня межа ${Math.round(r.bottom)} нижче навігації (${Math.round(navTop)})` });
      else if (r.top < topBottom - 0.5) problems.push({ what: label, why: `верхня межа ${Math.round(r.top)} під верхньою смугою (${Math.round(topBottom)})` });
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 20));
      if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) problems.push({ what: label, why: 'центр елемента перекритий іншим елементом' });
      if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA' && (r.height < 32 || r.width < 32) && !el.closest('p, li > div, td, label')) problems.push({ what: label, why: `мала цільова область ${Math.round(r.width)}×${Math.round(r.height)}` });
    }
    return { checked, problems };
  });
}

async function expectReachable(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  const { checked, problems } = await reachProblems(page);
  expect(checked, `${where}: на сторінці немає інтерактивних елементів`).toBeGreaterThan(0);
  expect(problems, `${where}: ${JSON.stringify(problems)}`).toEqual([]);
}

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
