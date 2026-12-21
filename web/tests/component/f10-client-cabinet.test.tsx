import { screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, ids, sessionRoutes, type Handler } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

const pets = [
  { id: 'pet-1', name: 'Мурка', species: 'кішка' },
  { id: 'pet-2', name: 'Рекс', species: 'собака', deceased: true },
];
const profile = (list = pets) => ({ id: ids.client, firstName: 'Петро', lastName: 'Шевченко', phone: '+380501234567', pets: list });
const base = (extra: Record<string, Handler> = {}) =>
  createFakeApi({ ...sessionRoutes('client'), [`GET /clients/${ids.client}`]: { body: profile() }, 'GET /appointments': { body: { items: [] } }, ...extra });

describe('F10 REQ-F-021, REQ-F-030: кабінет клієнта — тварини', () => {
  it('показує завантаження, потім список тварин із посиланнями на картки', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const api = base({ [`GET /clients/${ids.client}`]: async () => (await gate, { body: profile() }) });
    renderAs('client', api, '/cabinet');
    expect(await screen.findByRole('status')).toHaveTextContent(/Завантаження/);
    release();
    const link = await screen.findByRole('link', { name: /Мурка/ });
    expect(link).toHaveAttribute('href', '/cabinet/pets/pet-1');
  });

  it('позначає загиблу тварину і не змішує її з іншими', async () => {
    renderAs('client', base(), '/cabinet');
    const item = (await screen.findByRole('link', { name: /Рекс/ })).closest('li')!;
    expect(item).toHaveTextContent(/загин|померл/i);
    expect(within((await screen.findByRole('link', { name: /Мурка/ })).closest('li')!).queryByText(/загин|померл/i)).toBeNull();
  });

  it('порожній список: повідомлення й дія «Додати тварину»', async () => {
    renderAs('client', base({ [`GET /clients/${ids.client}`]: { body: profile([]) } }), '/cabinet');
    expect(await screen.findByText('У вас ще немає тварин')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Додати тварину' })).toBeInTheDocument();
  });

  it('помилка завантаження: повідомлення та «Повторити» повторює запит', async () => {
    let attempt = 0;
    const api = base({ [`GET /clients/${ids.client}`]: () => (++attempt === 1 ? { status: 500, body: { code: 'internal_error', message: 'x' } } : { body: profile() }) });
    const { user } = renderAs('client', api, '/cabinet');
    expect(await screen.findByRole('alert')).toHaveTextContent(/помилка|спробуйте/i);
    await user.click(screen.getByRole('button', { name: 'Повторити' }));
    expect(await screen.findByRole('link', { name: /Мурка/ })).toBeInTheDocument();
  });

  it('REQ-F-054: кабінет клієнта не викликає службових операцій', async () => {
    const api = base();
    renderAs('client', api, '/cabinet');
    await screen.findByRole('link', { name: /Мурка/ });
    expect(api.calls.filter((c) => /^\/(staff-accounts|clients\/search|staff-schedules)/.test(c.path))).toHaveLength(0);
  });

  it('доступність: axe без порушень', async () => {
    renderAs('client', base(), '/cabinet');
    await screen.findByRole('link', { name: /Мурка/ });
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe('F10 REQ-F-039, REQ-F-042 AC-F-042, REQ-NF-003: запис на прийом', () => {
  const slots = { items: [{ veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z', endsAt: '2027-06-01T07:20:00Z' }, { veterinarianId: ids.vet, startsAt: '2027-06-01T07:20:00Z', endsAt: '2027-06-01T07:40:00Z' }] };
  const appointment = { id: 'ap-1', clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z', endsAt: '2027-06-01T07:20:00Z', status: 'Підтверджено' };

  async function chooseSlot(user: ReturnType<typeof renderAs>['user']) {
    await user.selectOptions(await screen.findByLabelText('Тварина'), 'pet-1');
    await user.type(screen.getByLabelText('Дата'), '2027-06-01');
    return screen.findByRole('button', { name: '10:00' });
  }

  it('слоти показуються за Києвом (07:00Z літом → 10:00); у списку лише живі тварини', async () => {
    const api = base({ 'GET /appointment-slots': { body: slots } });
    const { user } = renderAs('client', api, '/cabinet/appointments/new');
    const select = await screen.findByLabelText('Тварина');
    expect(within(select).queryByRole('option', { name: /Рекс/ })).toBeNull();
    await chooseSlot(user);
    expect(screen.getByRole('button', { name: '10:20' })).toBeInTheDocument();
    expect(api.callsTo('GET', '/appointment-slots')[0]?.query).toMatchObject({ date: '2027-06-01' });
  });

  it('створює запис із ключем повтору; подвійне натискання дає один запит', async () => {
    const api = base({ 'GET /appointment-slots': { body: slots }, 'POST /appointments': async () => (await new Promise((r) => setTimeout(r, 50)), { status: 201, body: appointment }) });
    const { user } = renderAs('client', api, '/cabinet/appointments/new');
    await user.click(await chooseSlot(user));
    await user.dblClick(screen.getByRole('button', { name: 'Підтвердити запис' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/01\.06\.2027, 10:00/);
    const posts = api.callsTo('POST', '/appointments');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toMatchObject({ clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z' });
    expect((posts[0]?.body as { idempotencyKey: string }).idempotencyKey).toMatch(/\S{8,}/);
  });

  it('повтор після збою використовує той самий ключ (REQ-F-042)', async () => {
    let attempt = 0;
    const api = base({ 'GET /appointment-slots': { body: slots }, 'POST /appointments': () => (++attempt === 1 ? { status: 500, body: { code: 'internal_error', message: 'x' } } : { status: 201, body: appointment }) });
    const { user } = renderAs('client', api, '/cabinet/appointments/new');
    await user.click(await chooseSlot(user));
    await user.click(screen.getByRole('button', { name: 'Підтвердити запис' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Підтвердити запис' }));
    await screen.findByRole('status');
    const keys = api.callsTo('POST', '/appointments').map((c) => (c.body as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('409 schedule_conflict: повідомлення і повторне завантаження слотів', async () => {
    const api = base({ 'GET /appointment-slots': { body: slots }, 'POST /appointments': { status: 409, body: { code: 'schedule_conflict', message: 'x' } } });
    const { user } = renderAs('client', api, '/cabinet/appointments/new');
    await user.click(await chooseSlot(user));
    await user.click(screen.getByRole('button', { name: 'Підтвердити запис' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/зайнят|інший час/i);
    await waitFor(() => expect(api.callsTo('GET', '/appointment-slots').length).toBeGreaterThanOrEqual(2));
  });

  it('немає вільних слотів — окреме порожнє повідомлення', async () => {
    const { user } = renderAs('client', base({ 'GET /appointment-slots': { body: { items: [] } } }), '/cabinet/appointments/new');
    await user.selectOptions(await screen.findByLabelText('Тварина'), 'pet-1');
    await user.type(screen.getByLabelText('Дата'), '2027-06-01');
    expect(await screen.findByText(/немає вільного часу/i)).toBeInTheDocument();
  });
});

describe('F10 REQ-F-045: мої прийоми і скасування', () => {
  const list = { items: [
    { id: 'ap-1', clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-06-01T07:00:00Z', endsAt: '2027-06-01T07:20:00Z', status: 'Підтверджено' },
    { id: 'ap-2', clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt: '2027-05-01T07:00:00Z', endsAt: '2027-05-01T07:20:00Z', status: 'Проведений' },
  ] };

  it('показує час за Києвом і статус; «Скасувати» лише для підтверджених', async () => {
    renderAs('client', base({ 'GET /appointments': { body: list } }), '/cabinet');
    const confirmed = (await screen.findByText('01.06.2027, 10:00')).closest('li')!;
    expect(within(confirmed).getByText('Підтверджено')).toBeInTheDocument();
    expect(within(confirmed).getByRole('button', { name: /Скасувати/ })).toBeInTheDocument();
    const done = screen.getByText('01.05.2027, 10:00').closest('li')!;
    expect(within(done).queryByRole('button', { name: /Скасувати/ })).toBeNull();
  });

  it('скасування лише після підтвердження в діалозі; потім оновлює список', async () => {
    let cancelled = false;
    const api = base({
      'GET /appointments': () => ({ body: { items: [{ ...list.items[0]!, status: cancelled ? 'Скасований' : 'Підтверджено' }] } }),
      'POST /appointments/:id/cancellation': () => ((cancelled = true), { body: { ...list.items[0]!, status: 'Скасований' } }),
    });
    const { user } = renderAs('client', api, '/cabinet');
    await user.click(await screen.findByRole('button', { name: /Скасувати/ }));
    expect(api.callsTo('POST', '/appointments/ap-1/cancellation')).toHaveLength(0);
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Так, скасувати' }));
    expect(await screen.findByText('Скасований')).toBeInTheDocument();
    expect(api.callsTo('POST', '/appointments/ap-1/cancellation')).toHaveLength(1);
  });
});

describe('F10 REQ-F-054, REQ-NF-015: картка тварини і медична історія клієнта', () => {
  const record = { id: 'mr-1', petId: 'pet-1', authorId: ids.vet, recordType: 'аналіз', name: 'Загальний аналіз крові', performedDate: '2027-02-03', conclusion: 'У нормі', createdAt: '2027-02-03T10:00:00Z', versions: [{ versionId: 'v-1', reason: 'Первинний запис', createdAt: '2027-02-03T10:00:00Z', attachmentIds: ['att-1'] }] };
  const pet = { id: 'pet-1', name: 'Мурка', species: 'кішка', sex: 'Самка', breedUnknown: true, dataConfirmed: true, currentOwnerId: ids.client, deceased: false, ownershipClosed: false, needsChangeReview: false, changeProposals: [] };
  const petApi = (extra: Record<string, Handler> = {}) => base({ 'GET /pets/pet-1': { body: pet }, 'GET /pets/pet-1/medical-records': { body: { items: [record] } }, 'GET /pets/pet-1/recommendations': { body: { items: [] } }, 'GET /pets/pet-1/referrals': { body: { items: [] } }, ...extra });

  it('показує дані тварини й записи з датою та висновком', async () => {
    renderAs('client', petApi(), '/cabinet/pets/pet-1');
    expect(await screen.findByRole('heading', { name: 'Мурка' })).toBeInTheDocument();
    expect(await screen.findByText('Загальний аналіз крові')).toBeInTheDocument();
    expect(screen.getByText('У нормі')).toBeInTheDocument();
  });

  it('порожня історія — окреме повідомлення', async () => {
    renderAs('client', petApi({ 'GET /pets/pet-1/medical-records': { body: { items: [] } } }), '/cabinet/pets/pet-1');
    expect(await screen.findByText('Медичних записів ще немає')).toBeInTheDocument();
  });

  it('REQ-NF-015: вкладення завантажується запитом із Bearer-токеном, а не прямим посиланням', async () => {
    const created = vi.fn(() => 'blob:test');
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const api = petApi({ 'GET /medical-records/:rid/versions/:vid/attachments/:aid': { body: 'PDF' } });
    const { user } = renderAs('client', api, '/cabinet/pets/pet-1');
    await user.click(await screen.findByRole('button', { name: /Завантажити файл/ }));
    await waitFor(() => expect(api.callsTo('GET', '/medical-records/mr-1/versions/v-1/attachments/att-1')).toHaveLength(1));
    expect(api.callsTo('GET', /attachments/)[0]?.headers['authorization']).toBe('Bearer tok-client');
    expect(document.querySelector('a[href*="/attachments/"]')).toBeNull();
  });

  it('403 на медичну історію — повідомлення про відсутність прав, без витоку даних', async () => {
    renderAs('client', petApi({ 'GET /pets/pet-1/medical-records': { status: 403, body: { code: 'forbidden', message: 'x' } } }), '/cabinet/pets/pet-1');
    expect(await screen.findByRole('alert')).toHaveTextContent(/прав|доступ/i);
    expect(screen.queryByText('Загальний аналіз крові')).toBeNull();
  });

  it('медичні дані й форми не потрапляють у постійне сховище', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderAs('client', petApi(), '/cabinet/pets/pet-1');
    await screen.findByText('Загальний аналіз крові');
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe('F10 REQ-F-019, REQ-F-022 AC-F-022: самостійне додавання тварини', () => {
  async function fillPet(user: ReturnType<typeof renderAs>['user']) {
    await user.type(await screen.findByLabelText('Кличка'), 'Барсик');
    await user.type(screen.getByLabelText('Вид'), 'кіт');
    await user.selectOptions(screen.getByLabelText('Стать'), 'Самець');
    await user.click(screen.getByLabelText('Порода невідома'));
    await user.click(screen.getByLabelText('Дата народження невідома'));
  }

  it('без підтвердження наявності паспорта запиту немає', async () => {
    const api = base();
    const { user } = renderAs('client', api, '/cabinet/pets/new');
    await fillPet(user);
    await user.click(screen.getByRole('button', { name: 'Додати тварину' }));
    expect(screen.getByLabelText(/паспорт/i)).toHaveAccessibleDescription(/підтверд/i);
    expect(api.callsTo('POST', '/pets')).toHaveLength(0);
  });

  it('надсилає взаємовиключні поля коректно: breedUnknown без breed, birthUnknown без дати', async () => {
    const api = base({ 'POST /pets': { status: 201, body: { id: 'pet-5', name: 'Барсик', species: 'кіт' } } });
    const { user } = renderAs('client', api, '/cabinet/pets/new');
    await fillPet(user);
    await user.click(screen.getByLabelText(/паспорт/i));
    await user.click(screen.getByRole('button', { name: 'Додати тварину' }));
    await waitFor(() => expect(api.callsTo('POST', '/pets')).toHaveLength(1));
    const body = api.callsTo('POST', '/pets')[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ name: 'Барсик', species: 'кіт', sex: 'Самець', breedUnknown: true, birthUnknown: true, passportAvailableConfirmed: true });
    expect(body).not.toHaveProperty('breed');
    expect(body).not.toHaveProperty('birthDate');
    expect(body).not.toHaveProperty('clientId');
  });

  it('мікрочип: лише 15 цифр, інакше без запиту', async () => {
    const api = base();
    const { user } = renderAs('client', api, '/cabinet/pets/new');
    await fillPet(user);
    await user.click(screen.getByLabelText(/паспорт/i));
    await user.type(screen.getByLabelText('Номер мікрочипа'), '12345');
    await user.click(screen.getByRole('button', { name: 'Додати тварину' }));
    expect(screen.getByLabelText('Номер мікрочипа')).toHaveAccessibleDescription(/15/);
    expect(api.callsTo('POST', '/pets')).toHaveLength(0);
  });
});
