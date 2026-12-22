import { expect, type Page } from '@playwright/test';

// Перевірка досяжності дій на вузьких екранах (REQ-NF-001, REQ-NF-002): спільна для F10 і F11.
interface Problem {
  what: string;
  why: string;
}

/** Послідовно фокусує кожен інтерактивний елемент сторінки (зі скролом) і перевіряє, що він видимий і досяжний для дотику. */
const INTERACTIVE = 'main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary';

async function reachProblems(page: Page): Promise<{ checked: number; problems: Problem[] }> {
  return page.evaluate((interactive) => {
    // Плавне прокручування асинхронне: для вимірювання вимикаємо його.
    document.documentElement.style.scrollBehavior = 'auto';
    const nav = document.querySelector('.cab-nav');
    const top = document.querySelector('.cab-brand');
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
    const topBottom = top ? top.getBoundingClientRect().bottom : 0;
    const selector = interactive;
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
  }, INTERACTIVE);
}

export async function expectReachable(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  // `networkidle` не гарантує, що форму вже відображено: чекаємо на перший інтерактивний елемент.
  await page.locator(INTERACTIVE).first().waitFor({ state: 'visible' });
  const { checked, problems } = await reachProblems(page);
  expect(checked, `${where}: на сторінці немає інтерактивних елементів`).toBeGreaterThan(0);
  expect(problems, `${where}: ${JSON.stringify(problems)}`).toEqual([]);
}
