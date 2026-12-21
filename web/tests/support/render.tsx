import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { AppRoot } from '../../src/app/AppRoot.tsx';
import { createSessionStore, type Role } from '../../src/auth/session.ts';
import type { FakeApi } from './fake-api.ts';

export function renderApp(api: FakeApi, path = '/') {
  const user = userEvent.setup();
  render(<AppRoot fetchImpl={api.fetch} initialEntries={[path]} />);
  return { user };
}

const USER_IDS: Record<Role, string> = { client: 'client-1', administrator: 'staff-admin', veterinarian: 'staff-vet' };

/** Кабінет за наявного сеансу (сховище в пам’яті, початкове заповнення — лише для тестів). */
export function renderAs(role: Role, api: FakeApi, path: string) {
  const sessionStore = createSessionStore();
  sessionStore.set({ token: `tok-${role}`, role, userId: USER_IDS[role] });
  const user = userEvent.setup();
  render(<AppRoot fetchImpl={api.fetch} initialEntries={[path]} sessionStore={sessionStore} />);
  return { user, sessionStore };
}

export const CLIENT_PHONE = '+380501234567';
export const PASSWORD = 'правильний пароль 123';

/** Вхід клієнта через форму /login. */
export async function signInClient(api: FakeApi, phone = CLIENT_PHONE, password = PASSWORD) {
  const { user } = renderApp(api, '/login');
  await user.type(await screen.findByLabelText('Телефон'), phone);
  await user.type(screen.getByLabelText('Пароль'), password);
  await user.click(screen.getByRole('button', { name: 'Увійти' }));
  return { user };
}

/** Вхід працівника через форму /staff/login. */
export async function signInStaff(api: FakeApi, login = 'staff.user', password = PASSWORD) {
  const { user } = renderApp(api, '/staff/login');
  await user.type(await screen.findByLabelText('Логін'), login);
  await user.type(screen.getByLabelText('Пароль'), password);
  await user.click(screen.getByRole('button', { name: 'Увійти' }));
  return { user };
}

export async function expectHeading(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('heading', { name })).toBeInTheDocument());
}
