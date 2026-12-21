import { screen, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { describe, expect, it } from 'vitest';
import { createFakeApi } from '../support/fake-api.ts';
import { renderApp } from '../support/render.tsx';

describe('F10 головна сторінка (REQ-NF-001)', () => {
  it('має один заголовок h1 українською і три орієнтири: banner, main, contentinfo', async () => {
    renderApp(createFakeApi(), '/');
    const h1 = await screen.findAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]).toHaveTextContent(/[а-яіїєґ]/i);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    expect(document.title).toMatch(/[а-яіїєґ]/i);
  });

  it('основна дія — «Створити кабінет» (/register), додаткова — «Увійти» (/login); обидві в області main', async () => {
    renderApp(createFakeApi(), '/');
    const main = await screen.findByRole('main');
    expect(within(main).getByRole('link', { name: 'Створити кабінет' })).toHaveAttribute('href', '/register');
    expect(within(main).getByRole('link', { name: 'Увійти' })).toHaveAttribute('href', '/login');
  });

  it('основна навігація веде до входу клієнтів і працівників', async () => {
    renderApp(createFakeApi(), '/');
    const nav = await screen.findByRole('navigation', { name: 'Основна навігація' });
    expect(within(nav).getByRole('link', { name: /Вхід для клієнтів/ })).toHaveAttribute('href', '/login');
    expect(within(nav).getByRole('link', { name: /Вхід для працівників/ })).toHaveAttribute('href', '/staff/login');
  });

  it('hero-зображення: опис, адаптивні варіанти, розміри, пріоритетне завантаження', async () => {
    renderApp(createFakeApi(), '/');
    const img = await screen.findByRole('img', { name: /[а-яіїєґ]/i });
    const srcset = img.getAttribute('srcset') ?? '';
    for (const width of [640, 1280, 1670]) expect(srcset).toContain(`hero-${width}.webp ${width}w`);
    expect(img).toHaveAttribute('sizes');
    expect(img).toHaveAttribute('width', '1670');
    expect(img).toHaveAttribute('height', '941');
    expect(img.getAttribute('loading')).not.toBe('lazy');
    expect(img).toHaveAttribute('fetchpriority', 'high');
  });

  it('не містить вигаданих відгуків, рейтингів, статистики й контактів', async () => {
    renderApp(createFakeApi(), '/');
    const main = await screen.findByRole('main');
    expect(main.textContent ?? '').not.toMatch(/\d[.,]\d\s*\/\s*5|24\s*\/\s*7|відгук|★|⭐|\d+\s*(тис\.?|000)\s*\+?\s*(клієнт|власник|пацієнт)/i);
    expect(document.querySelectorAll('a[href^="tel:"], a[href^="mailto:"]')).toHaveLength(0);
  });

  it('перше, що отримує фокус, — посилання «Перейти до змісту», яке веде до main', async () => {
    const { user } = renderApp(createFakeApi(), '/');
    await screen.findByRole('main');
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Перейти до змісту' });
    expect(skip).toHaveFocus();
    expect(skip.getAttribute('href')).toBe('#main');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('не робить запитів до API', async () => {
    const api = createFakeApi();
    renderApp(api, '/');
    await screen.findByRole('main');
    expect(api.calls).toHaveLength(0);
  });

  it('невідома адреса: сторінка «Сторінку не знайдено» із посиланням на головну', async () => {
    renderApp(createFakeApi(), '/такої-немає');
    expect(await screen.findByRole('heading', { name: 'Сторінку не знайдено' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'На головну' })).toHaveAttribute('href', '/');
  });

  it('доступність: axe без порушень', async () => {
    renderApp(createFakeApi(), '/');
    await screen.findByRole('main');
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
