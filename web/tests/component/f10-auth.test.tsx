import { screen, waitFor } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, ids, sessionRoutes } from '../support/fake-api.ts';
import { CLIENT_PHONE, PASSWORD, expectHeading, renderApp, renderAs, signInClient, signInStaff } from '../support/render.tsx';

const profile = { id: ids.client, firstName: 'Петро', lastName: 'Шевченко', phone: CLIENT_PHONE, pets: [] };
const clientApi = (extra = {}) => createFakeApi({ ...sessionRoutes('client'), [`GET /clients/${ids.client}`]: { body: profile }, 'GET /appointments': { body: { items: [] } }, ...extra });

describe('F10 REQ-F-005 AC-F-005: вхід клієнта', () => {
  it('надсилає нормалізований телефон і пароль без змін, потім відкриває кабінет', async () => {
    const api = clientApi();
    await signInClient(api, '+38 (050) 123-45-67', ' пароль із пробілами по краях  ');
    await expectHeading('Мій кабінет');
    const [login] = api.callsTo('POST', '/auth/client-sessions');
    expect(login?.body).toEqual({ phone: CLIENT_PHONE, password: ' пароль із пробілами по краях  ' });
    expect(api.callsTo('GET', '/auth/sessions/current')[0]?.headers['authorization']).toBe('Bearer tok-client');
  });

  it('некоректний телефон: помилка біля поля, запиту до API немає', async () => {
    const api = clientApi();
    const { user } = renderApp(api, '/login');
    await user.type(await screen.findByLabelText('Телефон'), '0501234567');
    await user.type(screen.getByLabelText('Пароль'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Увійти' }));
    expect(await screen.findByLabelText('Телефон')).toHaveAccessibleDescription(/\+380/);
    expect(api.callsTo('POST', '/auth/client-sessions')).toHaveLength(0);
  });

  it('REQ-NF-011: 401 — загальне повідомлення, що не розкриває наявність телефону; сеансу немає', async () => {
    const api = clientApi({ 'POST /auth/client-sessions': { status: 401, body: { code: 'unauthorized', message: 'Невірні дані.' } } });
    await signInClient(api);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Невірн(ий|і) (телефон|дані)/i);
    expect(alert.textContent).not.toMatch(/не знайдено|не існує|не зареєстр/i);
    expect(screen.getByRole('heading', { name: 'Вхід' })).toBeInTheDocument();
  });

  it('REQ-NF-011: 429 — повідомлення про тимчасову недоступність входу, кнопка знову активна', async () => {
    const api = clientApi({ 'POST /auth/client-sessions': { status: 429, body: { code: 'login_locked', message: 'x' } } });
    await signInClient(api);
    expect(await screen.findByRole('alert')).toHaveTextContent(/пізніше/i);
    expect(screen.getByRole('button', { name: 'Увійти' })).toBeEnabled();
  });

  it('подвійне натискання «Увійти» надсилає один запит', async () => {
    const api = clientApi({ 'POST /auth/client-sessions': async () => (await new Promise((r) => setTimeout(r, 50)), { body: { accessToken: 't' } }) });
    const { user } = renderApp(api, '/login');
    await user.type(await screen.findByLabelText('Телефон'), CLIENT_PHONE);
    await user.type(screen.getByLabelText('Пароль'), PASSWORD);
    const button = screen.getByRole('button', { name: 'Увійти' });
    await user.dblClick(button);
    await waitFor(() => expect(api.callsTo('POST', '/auth/client-sessions')).toHaveLength(1));
  });

  it('доступність форми входу: axe без порушень', async () => {
    renderApp(createFakeApi(), '/login');
    await screen.findByRole('heading', { name: 'Вхід' });
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe('F10 REQ-F-013 AC-F-013: вхід працівника і початкова сторінка за роллю', () => {
  it.each([
    ['veterinarian', 'Кабінет ветеринара'],
    ['administrator', 'Кабінет адміністратора'],
  ] as const)('%s → %s', async (role, heading) => {
    const api = createFakeApi({ ...sessionRoutes(role), 'GET /appointments': { body: { items: [] } }, 'GET /clients/search': { body: { items: [] } } });
    await signInStaff(api, 'staff.user', PASSWORD);
    await expectHeading(heading);
    expect(api.callsTo('POST', '/auth/staff-sessions')[0]?.body).toEqual({ login: 'staff.user', password: PASSWORD });
    expect(api.callsTo('GET', '/auth/sessions/current')[0]?.headers['authorization']).toBe(`Bearer tok-${role}`);
  });

  it('лише для працівників: форма має поле «Логін», а не «Телефон»', async () => {
    renderApp(createFakeApi(), '/staff/login');
    expect(await screen.findByLabelText('Логін')).toBeInTheDocument();
    expect(screen.queryByLabelText('Телефон')).not.toBeInTheDocument();
  });
});

describe('F10 REQ-NF-015, REQ-F-018: доступ до розділів', () => {
  it('гість на /cabinet переспрямовується на вхід без запитів до даних', async () => {
    const api = clientApi();
    renderApp(api, '/cabinet');
    expect(await screen.findByRole('heading', { name: 'Вхід' })).toBeInTheDocument();
    expect(api.callsTo('GET', /^\/clients\//)).toHaveLength(0);
  });

  it.each([
    ['veterinarian', '/staff/admin'],
    ['administrator', '/staff/vet'],
    ['client', '/staff/vet'],
    ['client', '/staff/admin/staff'],
    ['veterinarian', '/cabinet'],
  ] as const)('%s на %s бачить «Доступ заборонено» і не надсилає запитів даних', async (role, path) => {
    const api = createFakeApi({ ...sessionRoutes(role) });
    renderAs(role, api, path);
    expect(await screen.findByRole('heading', { name: 'Доступ заборонено' })).toBeInTheDocument();
    expect(api.calls.filter((c) => !c.path.startsWith('/auth/'))).toHaveLength(0);
  });

  it('вихід: DELETE /auth/sessions/current з токеном, потім сторінка входу', async () => {
    const api = clientApi();
    const { user, sessionStore } = renderAs('client', api, '/cabinet');
    await user.click(await screen.findByRole('button', { name: 'Вийти' }));
    await screen.findByRole('heading', { name: 'Вхід' });
    expect(api.callsTo('DELETE', '/auth/sessions/current')[0]?.headers['authorization']).toBe('Bearer tok-client');
    expect(sessionStore.get()).toBeUndefined();
  });
});

describe('F10 REQ-NF-012 AC-NF-012: завершення сеансу й відсутність фонової активності', () => {
  it('401 під час роботи: повідомлення про завершений сеанс, повторний вхід, сеанс очищено', async () => {
    const api = clientApi({ [`GET /clients/${ids.client}`]: { status: 401, body: { code: 'unauthorized', message: 'x' } } });
    const { sessionStore } = renderAs('client', api, '/cabinet');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Сеанс завершено/);
    expect(screen.getByRole('heading', { name: 'Вхід' })).toBeInTheDocument();
    expect(sessionStore.get()).toBeUndefined();
  });

  it('після 401 застарілий токен більше не надсилається', async () => {
    const api = clientApi({ [`GET /clients/${ids.client}`]: { status: 401, body: { code: 'unauthorized', message: 'x' } } });
    renderAs('client', api, '/cabinet');
    await screen.findByRole('alert');
    const before = api.calls.length;
    fireEvent.focus(window);
    expect(api.calls.length).toBe(before);
  });

  it('жодних таймерів опитування та запитів на focus/visibilitychange', async () => {
    const intervals = vi.spyOn(window, 'setInterval');
    const api = clientApi();
    renderAs('client', api, '/cabinet');
    await screen.findByRole('heading', { name: 'Мій кабінет' });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    const before = api.calls.length;
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 100));
    expect(api.calls.length).toBe(before);
    expect(intervals.mock.calls.filter(([, delay]) => (delay ?? 0) >= 1000)).toHaveLength(0);
    intervals.mockRestore();
  });

  it('REQ-NF-014: після входу токен і дані не потрапляють у localStorage/sessionStorage/cookie', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const api = clientApi();
    await signInClient(api);
    await expectHeading('Мій кабінет');
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    setItem.mockRestore();
  });
});
