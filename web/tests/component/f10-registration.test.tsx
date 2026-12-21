import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeApi } from '../support/fake-api.ts';
import { renderApp } from '../support/render.tsx';

const PHONE = '+380671112233';
async function fillRegistration(user: ReturnType<typeof renderApp>['user']) {
  await user.type(await screen.findByLabelText(/Ім.я/), 'Олена');
  await user.type(screen.getByLabelText('Прізвище'), 'Коваль');
  await user.type(screen.getByLabelText('Телефон'), '+38 (067) 111-22-33');
  await user.click(screen.getByRole('button', { name: 'Отримати код' }));
}

describe('F10 REQ-F-003 AC-F-003, REQ-F-006: самореєстрація клієнта', () => {
  it('код → підтвердження: два кроки, дані надсилаються без змін пароля', async () => {
    const api = createFakeApi({
      'POST /auth/client-registrations': { status: 202, body: { status: 'requested', retryAfterSeconds: 60 } },
      'POST /auth/client-registrations/confirmation': { status: 201, body: { id: 'client-9' } },
    });
    const { user } = renderApp(api, '/register');
    await fillRegistration(user);
    expect(api.callsTo('POST', '/auth/client-registrations')[0]?.body).toEqual({ firstName: 'Олена', lastName: 'Коваль', phone: PHONE });

    await user.type(await screen.findByLabelText('Код з SMS'), '200000');
    const password = '  пароль із пробілами  ';
    await user.type(screen.getByLabelText('Пароль'), password);
    await user.click(screen.getByRole('button', { name: 'Підтвердити' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/зареєстровано|створено/i);
    expect(api.callsTo('POST', '/auth/client-registrations/confirmation')[0]?.body).toEqual({ phone: PHONE, code: '200000', password });
    expect(screen.getByRole('link', { name: 'Увійти' })).toHaveAttribute('href', '/login');
  });

  it('REQ-NF-010: пароль із 14 символів відхиляється в інтерфейсі без запиту', async () => {
    const api = createFakeApi({ 'POST /auth/client-registrations': { status: 202, body: { status: 'requested', retryAfterSeconds: 60 } } });
    const { user } = renderApp(api, '/register');
    await fillRegistration(user);
    await user.type(await screen.findByLabelText('Код з SMS'), '200000');
    await user.type(screen.getByLabelText('Пароль'), 'a'.repeat(14));
    await user.click(screen.getByRole('button', { name: 'Підтвердити' }));
    expect(screen.getByLabelText('Пароль')).toHaveAccessibleDescription(/15/);
    expect(api.callsTo('POST', '/auth/client-registrations/confirmation')).toHaveLength(0);
  });

  it('REQ-NF-006, DEP-002: «не підтверджено» не видається за успіх; можна повторити', async () => {
    const api = createFakeApi({ 'POST /auth/client-registrations': { status: 202, body: { status: 'unconfirmed' } } });
    const { user } = renderApp(api, '/register');
    await fillRegistration(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/SMS.*(не підтверджен|не вдалося)/i);
    expect(screen.queryByLabelText('Код з SMS')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Спробувати ще раз|Отримати код/ })).toBeEnabled();
  });

  it('номер уже зареєстровано: зрозуміле повідомлення', async () => {
    const api = createFakeApi({ 'POST /auth/client-registrations': { status: 409, body: { code: 'phone_already_registered', message: 'x' } } });
    const { user } = renderApp(api, '/register');
    await fillRegistration(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/вже/i);
  });
});

describe('F10 REQ-F-004, REQ-F-014: установлення пароля за посиланням', () => {
  it.each([
    ['/invitation', 'POST /auth/client-invitations/confirmation', '/login'],
    ['/staff/password', 'POST /auth/staff-password-links/confirmation', '/staff/login'],
  ] as const)('%s: токен із посилання йде в запит і не показується на сторінці', async (path, route, loginHref) => {
    const api = createFakeApi({ [route]: { status: 204 } });
    const { user } = renderApp(api, `${path}#token=секрет-токен-123`);
    await user.type(await screen.findByLabelText('Пароль'), 'довгий пароль для входу');
    await user.click(screen.getByRole('button', { name: 'Встановити пароль' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/пароль.*(встановлено|збережено)/i);
    const [method, url] = route.split(' ') as [string, string];
    expect(api.callsTo(method, url)[0]?.body).toEqual({ token: 'секрет-токен-123', password: 'довгий пароль для входу' });
    expect(document.body.textContent).not.toContain('секрет-токен-123');
    expect(screen.getByRole('link', { name: 'Увійти' })).toHaveAttribute('href', loginHref);
  });

  it('недійсне посилання (link_invalid) — окреме повідомлення', async () => {
    const api = createFakeApi({ 'POST /auth/client-invitations/confirmation': { status: 400, body: { code: 'link_invalid', message: 'x' } } });
    const { user } = renderApp(api, '/invitation#token=x');
    await user.type(await screen.findByLabelText('Пароль'), 'довгий пароль для входу');
    await user.click(screen.getByRole('button', { name: 'Встановити пароль' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/посилання/i);
  });

  it('без токена форма не показується', async () => {
    renderApp(createFakeApi(), '/invitation');
    expect(await screen.findByRole('alert')).toHaveTextContent(/посилання/i);
    expect(screen.queryByLabelText('Пароль')).not.toBeInTheDocument();
  });
});
