import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, ids, sessionRoutes, type Handler } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

const staff = [
  { id: ids.admin, login: 'admin.first', role: 'administrator', blocked: false },
  { id: ids.vet, login: 'vet.olena', role: 'veterinarian', blocked: false },
  { id: ids.vet2, login: 'vet.petro', role: 'veterinarian', blocked: true },
];
const adminApi = (extra: Record<string, Handler> = {}) =>
  createFakeApi({
    ...sessionRoutes('administrator'),
    'GET /staff-accounts': { body: { items: staff } },
    'GET /clients/search': { body: { items: [{ id: ids.client, firstName: 'Петро', lastName: 'Шевченко', phone: '+380501234567' }] } },
    'GET /appointments': { body: { items: [] } },
    'GET /recommendations': { body: { items: [] } },
    ...extra,
  });

describe('F10 REQ-F-054, REQ-F-064, REQ-NF-015: адміністратор не звертається до медичної частини', () => {
  it.each(['/staff/admin', '/staff/admin/staff', '/staff/admin/appointments', '/staff/admin/appointments/new', '/staff/admin/pets'])('%s не викликає медичних операцій', async (path) => {
    const api = adminApi();
    renderAs('administrator', api, path);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(api.calls.filter((c) => /medical|referral|\/recommendations\/|\/pets\/[^/]+\/recommendations/.test(c.path))).toHaveLength(0);
    cleanup();
  });

  it('картка тварини в адміністратора без розділу медичної історії', async () => {
    const api = adminApi({ 'GET /pets/pet-1': { body: { id: 'pet-1', name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, dataConfirmed: true, currentOwnerId: ids.client, deceased: false, ownershipClosed: false, needsChangeReview: false, changeProposals: [] } } });
    renderAs('administrator', api, '/staff/admin/pets/pet-1');
    expect(await screen.findByRole('heading', { name: 'Мурка' })).toBeInTheDocument();
    expect(screen.queryByText(/Медична історія/i)).toBeNull();
    expect(api.calls.filter((c) => /medical|referral|recommendation/.test(c.path))).toHaveLength(0);
  });
});

describe('F10 REQ-F-034 AC-F-034: пошук клієнтів', () => {
  it('пошук за телефоном нормалізує номер і показує результат', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, '/staff/admin');
    await user.type(await screen.findByLabelText('Телефон'), '+38 (050) 123-45-67');
    await user.click(screen.getByRole('button', { name: 'Знайти' }));
    expect(await screen.findByText(/Шевченко Петро|Петро Шевченко/)).toBeInTheDocument();
    expect(api.callsTo('GET', '/clients/search').at(-1)?.query).toMatchObject({ phone: '+380501234567' });
  });

  it('порожній результат — «Клієнтів не знайдено»; помилка формату — без запиту', async () => {
    const api = adminApi({ 'GET /clients/search': { body: { items: [] } } });
    const { user } = renderAs('administrator', api, '/staff/admin');
    await user.type(await screen.findByLabelText('Телефон'), '123');
    await user.click(screen.getByRole('button', { name: 'Знайти' }));
    expect(screen.getByLabelText('Телефон')).toHaveAccessibleDescription(/\+380/);
    const before = api.callsTo('GET', '/clients/search').length;
    await user.clear(screen.getByLabelText('Телефон'));
    await user.type(screen.getByLabelText('Прізвище або ім’я'), 'Невідомий');
    await user.click(screen.getByRole('button', { name: 'Знайти' }));
    expect(await screen.findByText('Клієнтів не знайдено')).toBeInTheDocument();
    expect(api.callsTo('GET', '/clients/search').length).toBe(before + 1);
  });
});

describe('F10 REQ-F-004: профіль клієнта і запрошення', () => {
  it('створює профіль, потім запрошення; посилання показується один раз і не зберігається', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const api = adminApi({
      'POST /clients': { status: 201, body: { id: 'client-7', firstName: 'Олена', lastName: 'Коваль', phone: '+380671112233', pets: [] } },
      'POST /clients/:id/invitations': { status: 201, body: { token: 'одноразовий-токен-777', expiresAt: '2027-01-01T10:00:00Z' } },
    });
    const { user } = renderAs('administrator', api, '/staff/admin/clients/new');
    await user.type(await screen.findByLabelText(/Ім.я/), 'Олена');
    await user.type(screen.getByLabelText('Прізвище'), 'Коваль');
    await user.type(screen.getByLabelText('Телефон'), '+380 67 111 22 33');
    await user.click(screen.getByRole('button', { name: 'Створити профіль' }));
    expect(api.callsTo('POST', '/clients')[0]?.body).toMatchObject({ firstName: 'Олена', lastName: 'Коваль', phone: '+380671112233' });
    await user.click(await screen.findByRole('button', { name: 'Створити запрошення' }));
    const dialog = await screen.findByRole('dialog', { name: /Запрошення/ });
    expect(dialog).toHaveTextContent(/лише один раз|один раз/i);
    expect((within(dialog).getByLabelText('Посилання') as HTMLInputElement).value).toContain('/invitation#token=одноразовий-токен-777');
    await user.click(within(dialog).getByRole('button', { name: 'Закрити' }));
    expect(document.body.textContent).not.toContain('одноразовий-токен-777');
    expect(document.querySelector('input[value*="одноразовий-токен-777"]')).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('F10 REQ-F-012, REQ-F-015, REQ-F-016, REQ-F-017: працівники', () => {
  it('показує логін, роль і стан; порожній список має окремий текст', async () => {
    renderAs('administrator', adminApi(), '/staff/admin/staff');
    const row = (await screen.findByText('vet.petro')).closest('tr')!;
    expect(row).toHaveTextContent(/Ветеринар/);
    expect(row).toHaveTextContent(/Заблоковано/);
    expect(within((await screen.findByText('admin.first')).closest('tr')!).getByText('Адміністратор')).toBeInTheDocument();
  });

  it('REQ-F-012: логін перевіряється (3–50, латиниця, цифри, . _ -) без запиту', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, '/staff/admin/staff');
    await user.type(await screen.findByLabelText('Логін'), 'лікар');
    await user.selectOptions(screen.getByLabelText('Роль'), 'veterinarian');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(screen.getByLabelText('Логін')).toHaveAccessibleDescription(/3|латин/i);
    expect(api.callsTo('POST', '/staff-accounts')).toHaveLength(0);
  });

  it('створює обліковий запис, потім одноразове посилання для пароля', async () => {
    const api = adminApi({
      'POST /staff-accounts': { status: 201, body: { id: 'staff-9', login: 'vet.new', role: 'veterinarian', blocked: false } },
      'POST /staff-accounts/:id/password-links': { status: 201, body: { token: 'токен-працівника-42', expiresAt: '2027-01-01T10:00:00Z' } },
    });
    const { user } = renderAs('administrator', api, '/staff/admin/staff');
    await user.type(await screen.findByLabelText('Логін'), 'vet.new');
    await user.selectOptions(screen.getByLabelText('Роль'), 'veterinarian');
    await user.click(screen.getByRole('button', { name: 'Створити обліковий запис' }));
    expect(api.callsTo('POST', '/staff-accounts')[0]?.body).toEqual({ login: 'vet.new', role: 'veterinarian' });
    await user.click(await screen.findByRole('button', { name: /Посилання для пароля.*vet\.new|vet\.new.*Посилання для пароля/ }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Посилання') as HTMLInputElement).value).toContain('/staff/password#token=токен-працівника-42');
  });

  it('блокування: PATCH {blocked:true} після підтвердження; розблокування — {blocked:false}', async () => {
    const api = adminApi({ 'PATCH /staff-accounts/:id': (call) => ({ body: { ...staff[1]!, blocked: (call.body as { blocked: boolean }).blocked } }) });
    const { user } = renderAs('administrator', api, '/staff/admin/staff');
    const row = (await screen.findByText('vet.olena')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /Заблокувати/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Так, заблокувати' }));
    await waitFor(() => expect(api.callsTo('PATCH', `/staff-accounts/${ids.vet}`)[0]?.body).toEqual({ blocked: true }));
    const blockedRow = screen.getByText('vet.petro').closest('tr')!;
    await user.click(within(blockedRow).getByRole('button', { name: /Розблокувати/ }));
    await waitFor(() => expect(api.callsTo('PATCH', `/staff-accounts/${ids.vet2}`)[0]?.body).toEqual({ blocked: false }));
  });

  it('REQ-F-017: відмови сервера (останній адміністратор, самоблокування) показуються зрозуміло', async () => {
    const api = adminApi({ 'PATCH /staff-accounts/:id': { status: 409, body: { code: 'last_administrator_protected', message: 'x' } } });
    const { user } = renderAs('administrator', api, '/staff/admin/staff');
    const row = (await screen.findByText('admin.first')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: /Заблокувати/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Так, заблокувати' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/адміністратор/i);
  });
});

describe('F10 REQ-F-039, REQ-F-051, REQ-NF-003: запис, внесений адміністратором', () => {
  const pet = { id: 'pet-1', name: 'Мурка', species: 'кішка' };
  const profile = { id: ids.client, firstName: 'Петро', lastName: 'Шевченко', phone: '+380501234567', pets: [pet] };
  async function fill(user: ReturnType<typeof renderAs>['user'], time: string, date: string) {
    await user.type(await screen.findByLabelText('Телефон клієнта'), '+380501234567');
    await user.click(screen.getByRole('button', { name: 'Знайти клієнта' }));
    await user.click(await screen.findByRole('button', { name: /Шевченко Петро|Петро Шевченко/ }));
    await user.selectOptions(await screen.findByLabelText('Тварина'), 'pet-1');
    await user.selectOptions(screen.getByLabelText('Ветеринар'), ids.vet);
    await user.type(screen.getByLabelText('Дата'), date);
    await user.type(screen.getByLabelText('Час'), time);
  }
  const api = () => adminApi({ [`GET /clients/${ids.client}`]: { body: profile }, 'POST /appointments': { status: 201, body: { id: 'ap-1', clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z', endsAt: '2027-06-01T07:20:00Z', status: 'Підтверджено' } } });

  it('неіснуючий місцевий час (2027-03-28 03:30) відхиляється без запиту й без зсуву', async () => {
    const fake = api();
    const { user } = renderAs('administrator', fake, '/staff/admin/appointments/new');
    await fill(user, '03:30', '2027-03-28');
    await user.click(screen.getByRole('button', { name: 'Створити запис' }));
    expect(screen.getByLabelText('Час')).toHaveAccessibleDescription(/не існує/i);
    expect(fake.callsTo('POST', '/appointments')).toHaveLength(0);
  });

  it('неоднозначний час (2027-10-31 03:30) відхиляється окремим повідомленням', async () => {
    const fake = api();
    const { user } = renderAs('administrator', fake, '/staff/admin/appointments/new');
    await fill(user, '03:30', '2027-10-31');
    await user.click(screen.getByRole('button', { name: 'Створити запис' }));
    expect(screen.getByLabelText('Час')).toHaveAccessibleDescription(/неоднозначн|двічі/i);
    expect(fake.callsTo('POST', '/appointments')).toHaveLength(0);
  });

  it('допустимий час: UTC-момент за Києвом і ключ повтору; ветеринари — лише не заблоковані', async () => {
    const fake = api();
    const { user } = renderAs('administrator', fake, '/staff/admin/appointments/new');
    const vets = await screen.findByLabelText('Ветеринар');
    expect(within(vets).getByRole('option', { name: /vet\.olena/ })).toBeInTheDocument();
    expect(within(vets).queryByRole('option', { name: /vet\.petro/ })).toBeNull();
    await fill(user, '10:00', '2027-06-01');
    await user.click(screen.getByRole('button', { name: 'Створити запис' }));
    await waitFor(() => expect(fake.callsTo('POST', '/appointments')).toHaveLength(1));
    expect(fake.callsTo('POST', '/appointments')[0]?.body).toMatchObject({ clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z' });
    expect((fake.callsTo('POST', '/appointments')[0]?.body as { idempotencyKey: string }).idempotencyKey).toMatch(/\S{8,}/);
  });
});

describe('F10 REQ-NF-001: доступність адміністративних сторінок', () => {
  it.each(['/staff/admin', '/staff/admin/staff'])('%s: axe без порушень', async (path) => {
    renderAs('administrator', adminApi(), path);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe('F10 REQ-F-036 AC-F-036: розклад ветеринара на дату', () => {
  it('зберігає інтервали PUT-запитом; кінець має бути пізніше початку', async () => {
    const api = adminApi({ 'GET /staff-schedules/:id/:date': { body: { intervals: [] } }, 'PUT /staff-schedules/:id/:date': (call) => ({ body: call.body }) });
    const { user } = renderAs('administrator', api, '/staff/admin/schedule');
    await user.selectOptions(await screen.findByLabelText('Ветеринар'), ids.vet);
    await user.type(screen.getByLabelText('Дата'), '2027-06-01');
    await user.click(await screen.findByRole('button', { name: 'Додати інтервал' }));
    await user.type(screen.getByLabelText('Початок 1'), '18:00');
    await user.type(screen.getByLabelText('Кінець 1'), '09:00');
    await user.click(screen.getByRole('button', { name: 'Зберегти розклад' }));
    expect(screen.getByLabelText('Кінець 1')).toHaveAccessibleDescription(/пізніше/i);
    expect(api.callsTo('PUT', /staff-schedules/)).toHaveLength(0);
    await user.clear(screen.getByLabelText('Початок 1'));
    await user.type(screen.getByLabelText('Початок 1'), '09:00');
    await user.clear(screen.getByLabelText('Кінець 1'));
    await user.type(screen.getByLabelText('Кінець 1'), '13:00');
    await user.click(screen.getByRole('button', { name: 'Зберегти розклад' }));
    await waitFor(() => expect(api.callsTo('PUT', `/staff-schedules/${ids.vet}/2027-06-01`)).toHaveLength(1));
    expect(api.callsTo('PUT', `/staff-schedules/${ids.vet}/2027-06-01`)[0]?.body).toEqual({ intervals: [{ start: '09:00', end: '13:00' }] });
  });
});
