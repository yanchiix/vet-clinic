import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { noHorizontalOverflow } from './support.ts';

const axeSource = readFileSync(join(import.meta.dirname, '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

test.describe('F10 головна сторінка у браузері (REQ-NF-001, REQ-NF-002)', () => {
  test('зміст завантажується, hero-зображення відображається, жодного горизонтального прокручування', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const natural = await page.locator('main img').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth);
    expect(natural).toBeGreaterThan(0);
    await noHorizontalOverflow(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  });

  test('композиція: заголовок і основна кнопка у вільній частині зображення, не перекривають тварин', async ({ page }, info) => {
    await page.goto('/');
    const h1 = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    const cta = (await page.getByRole('link', { name: 'Створити кабінет' }).boundingBox())!;
    const img = (await page.locator('main img').first().boundingBox())!;
    const viewport = page.viewportSize()!;
    if (viewport.width >= 1024) {
      expect(h1.x + h1.width).toBeLessThanOrEqual(viewport.width * 0.42);
      expect(cta.x + cta.width).toBeLessThanOrEqual(viewport.width * 0.42);
    } else {
      // Смартфон: зображення — банер угорі, текст під ним без накладання.
      expect(h1.y).toBeGreaterThanOrEqual(img.y + img.height - 1);
    }
    expect(cta.height).toBeGreaterThanOrEqual(44);
    info.annotations.push({ type: 'viewport', description: `${viewport.width}x${viewport.height}` });
  });

  test('основна дія видима без прокручування на екрані пристрою', async ({ page }) => {
    await page.goto('/');
    const cta = page.getByRole('link', { name: 'Створити кабінет' });
    await expect(cta).toBeInViewport();
  });

  test('axe-core у справжньому браузері (включно з контрастом): без порушень', async ({ page }) => {
    await page.goto('/');
    // Контраст вимірюється після завершення вхідних анімацій.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await page.evaluate(axeSource);
    const violations = await page.evaluate(async () => (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v: any) => `${v.id}: ${v.nodes.length}`));
    expect(violations).toEqual([]);
  });

  test('prefers-reduced-motion вимикає анімації', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.waitForTimeout(300);
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().duration as number) > 50).length);
    expect(running).toBe(0);
  });

  test('клавіатура: «Перейти до змісту» першим, видимий фокус', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Перейти до змісту' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
  });

  test('ширини 360/768/1280: без обрізання та горизонтальної прокрутки', async ({ page }) => {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await noHorizontalOverflow(page);
    }
  });
});
