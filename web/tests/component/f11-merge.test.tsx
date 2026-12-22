import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { describe, expect, it, vi } from 'vitest';
import { createFakeApi, sessionRoutes, type Handler } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

const PATH = '/staff/admin/clients/merge';
const KEPT = { id: 'c-kept', firstName: 'Петро', lastName: 'Шевченко', phone: '+380671234567' };
const DUP = { id: 'c-dup', firstName: 'Петро', lastName: 'Шевченко-Дубль', phone: '+380501112233' };

const preview = (over: Record<string, unknown> = {}) => ({
  keptClient: { ...KEPT, hasPassword: true, archived: false },
  duplicateClient: { ...DUP, hasPassword: true, archived: false },
  pets: [
    { id: 'pet-1', name: 'Мурка', species: 'кішка' },
    { id: 'pet-2', name: 'Рекс', species: 'собака', deceased: true },
  ],
  appointmentsByStatus: { Підтверджено: 1, Скасований: 1 },
  waitingListItems: [{ recommendationId: 'rec-1', petId: 'pet-1', petName: 'Мурка', recommendedDate: '2026-10-20', hasLinkedAppointment: false }],
  conflicts: [],
  warnings: [],
  previewDigest: 'digest-1',
  ...over,
});

const searchByPhone = (call: { query: Record<string, string> }) => ({
  body: { items: [call.query.phone === KEPT.phone ? KEPT : call.query.phone === DUP.phone ? DUP : null].filter(Boolean) },
});

const adminApi = (extra: Record<string, Handler> = {}) =>
  createFakeApi({
    ...sessionRoutes('administrator'),
    'GET /clients/search': searchByPhone,
    'GET /clients/:id/merge-preview': { body: preview() },
    'POST /clients/:id/merges': { body: { keptClientId: KEPT.id, duplicateClientId: DUP.id, mergedAt: '2026-12-22T10:00:00Z', movedPets: 2, movedAppointments: 2 } },
    ...extra,
  });

type User = ReturnType<typeof renderAs>['user'];

async function pick(user: User, keptLabel = 'залишуваного профілю', dupLabel = 'профілю-дубля') {
  await user.type(await screen.findByLabelText(`Телефон ${keptLabel}`), KEPT.phone);
  await user.click(screen.getByRole('button', { name: 'Знайти залишуваний профіль' }));
  await user.click(await screen.findByRole('button', { name: 'Обрати як залишуваний' }));
  await user.type(screen.getByLabelText(`Телефон ${dupLabel}`), DUP.phone);
  await user.click(screen.getByRole('button', { name: 'Знайти профіль-дубль' }));
  await user.click(await screen.findByRole('button', { name: 'Обрати як дубль' }));
}

async function openPreview(user: User) {
  await pick(user);
  await user.click(screen.getByRole('button', { name: 'Переглянути наслідки' }));
  return screen.findByRole('region', { name: 'Наслідки об’єднання' });
}

async function fillForm(user: User, reason = 'Одна людина, два профілі') {
  await user.type(screen.getByLabelText('Причина об’єднання'), reason);
  await user.click(screen.getByRole('radio', { name: /Документ перевірено/ }));
}

describe('F11 REQ-F-090 доступ до екрана', () => {
  it('AC-F-090: адміністратор відкриває екран з головної сторінки кабінету', async () => {
    const api = adminApi({ 'GET /appointments': { body: { items: [] } }, 'GET /recommendations': { body: { items: [] } } });
    const { user } = renderAs('administrator', api, '/staff/admin');
    await user.click(await screen.findByRole('link', { name: 'Об’єднати профілі' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Об’єднання профілів/ })).toBeInTheDocument();
  });

  it.each(['veterinarian', 'client'] as const)('AC-F-090 / REQ-NF-015: %s не бачить екрана й не викликає операцій об’єднання', async (role) => {
    const api = createFakeApi({ ...sessionRoutes(role), 'GET /appointments': { body: { items: [] } }, 'GET /pets': { body: { items: [] } } });
    renderAs(role, api, PATH);
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: /Об’єднання профілів/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Об’єднати профілі' })).toBeNull();
    expect(api.calls.filter((c) => /merge/.test(c.path))).toHaveLength(0);
  });
});

describe('F11 REQ-F-090 вибір профілів і перегляд наслідків', () => {
  it('AC-F-090: профілі обираються через пошук за нормалізованим телефоном; запит перегляду містить обидва ідентифікатори', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await pick(user);
    expect(api.callsTo('GET', '/clients/search')[0]?.query).toMatchObject({ phone: KEPT.phone });
    await user.click(screen.getByRole('button', { name: 'Переглянути наслідки' }));
    await screen.findByRole('region', { name: 'Наслідки об’єднання' });
    const call = api.callsTo('GET', '/clients/c-kept/merge-preview')[0];
    expect(call?.query).toMatchObject({ duplicateClientId: DUP.id });
  });

  it('AC-F-090: «Переглянути наслідки» недоступна, доки не обрано обидва профілі; один і той самий профіль не обирається двічі', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    expect(await screen.findByRole('button', { name: 'Переглянути наслідки' })).toBeDisabled();
    await user.type(screen.getByLabelText('Телефон залишуваного профілю'), KEPT.phone);
    await user.click(screen.getByRole('button', { name: 'Знайти залишуваний профіль' }));
    await user.click(await screen.findByRole('button', { name: 'Обрати як залишуваний' }));
    expect(screen.getByRole('button', { name: 'Переглянути наслідки' })).toBeDisabled();
    await user.type(screen.getByLabelText('Телефон профілю-дубля'), KEPT.phone);
    await user.click(screen.getByRole('button', { name: 'Знайти профіль-дубль' }));
    expect(await screen.findByText(/Цей профіль уже обрано як залишуваний/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Обрати як дубль' })).toBeNull();
  });

  it('AC-F-090 / REQ-F-088: наслідки показують профілі, картки, прийоми за статусами й рядки списку очікування', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    const region = await openPreview(user);
    expect(within(region).getByText(/Шевченко-Дубль/)).toBeInTheDocument();
    expect(within(region).getByText(KEPT.phone)).toBeInTheDocument();
    expect(within(region).getByText(DUP.phone)).toBeInTheDocument();
    expect(within(region).getByText('Мурка', { selector: 'li *, li' })).toBeInTheDocument();
    expect(within(region).getByText(/Рекс/)).toBeInTheDocument();
    expect(within(region).getByText(/Померла/)).toBeInTheDocument();
    expect(within(region).getByText(/Підтверджено.{0,5}1/)).toBeInTheDocument();
    expect(within(region).getByText(/Скасований.{0,5}1/)).toBeInTheDocument();
    expect(within(region).getByRole('heading', { name: /Список очікування/ })).toBeInTheDocument();
  });

  it('AC-F-090 / REQ-F-054: екран не звертається до медичної частини', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    expect(api.calls.filter((c) => /medical|referral|recommendations/.test(c.path))).toHaveLength(0);
    expect(api.unmatched).toEqual([]);
  });

  it('AC-F-090 / BDD-072: блокувальний конфлікт показується як помилка й вимикає «Об’єднати профілі»', async () => {
    const api = adminApi({
      'GET /clients/:id/merge-preview': { body: preview({ conflicts: [{ code: 'merge_access_recovery_open', message: 'Незавершене відновлення доступу.' }] }) },
    });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Незавершене відновлення доступу.');
    await fillForm(user);
    expect(screen.getByRole('button', { name: 'Об’єднати профілі' })).toBeDisabled();
  });

  it('AC-F-090 / BDD-063: застереження показуються, але не блокують дію', async () => {
    const api = adminApi({
      'GET /clients/:id/merge-preview': { body: preview({ warnings: [{ code: 'possible_duplicate_pets', message: 'Є картки з однаковою кличкою й видом.' }] }) },
    });
    const { user } = renderAs('administrator', api, PATH);
    const region = await openPreview(user);
    expect(within(region).getByText('Є картки з однаковою кличкою й видом.')).toBeInTheDocument();
    await fillForm(user);
    expect(screen.getByRole('button', { name: 'Об’єднати профілі' })).toBeEnabled();
  });
});

describe('F11 REQ-F-090 підтвердження незворотної операції', () => {
  it('AC-F-090: кнопка недоступна без причини й без позитивного результату перевірки документа', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    const button = screen.getByRole('button', { name: 'Об’єднати профілі' });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Причина об’єднання'), 'Одна людина');
    expect(button).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Особу не підтверджено/ }));
    expect(button).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Документ перевірено/ }));
    expect(button).toBeEnabled();
    await user.clear(screen.getByLabelText('Причина об’єднання'));
    expect(button).toBeDisabled();
  });

  it('AC-F-090 / BDD-074: діалог називає обидва профілі, попереджає про незворотність і архівацію; без позначки підтвердити не можна', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    const dialog = await screen.findByRole('dialog', { name: /Підтвердження незворотного об’єднання/ });
    expect(within(dialog).getByText(/Шевченко-Дубль/)).toBeInTheDocument();
    expect(within(dialog).getByText(DUP.phone)).toBeInTheDocument();
    expect(within(dialog).getByText(KEPT.phone)).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/незворотн/);
    expect(dialog).toHaveTextContent(/архівовано/);
    expect(dialog).toHaveTextContent(/номер.{0,40}зарезервован/);
    const confirm = within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    expect(confirm).toBeEnabled();
    expect(api.callsTo('POST', /merges/)).toHaveLength(0);
  });

  it('AC-F-090: «Скасувати» закриває діалог без запиту; позначка скидається', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Скасувати' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.callsTo('POST', /merges/)).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' })).not.toBeChecked();
  });

  it('AC-F-090 / REQ-F-087: запит містить обидва ідентифікатори, причину, позитивний результат, підтвердження, відбиток і ключ повтору', async () => {
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user, '  Одна людина, два профілі  ');
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' }));
    expect(await screen.findByText(/Профілі об’єднано/)).toBeInTheDocument();
    const posts = api.callsTo('POST', '/clients/c-kept/merges');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({
      duplicateClientId: DUP.id,
      reason: 'Одна людина, два профілі',
      documentCheckResult: 'positive',
      confirmIrreversible: true,
      previewDigest: 'digest-1',
      idempotencyKey: expect.stringMatching(/\S+/),
    });
    expect(screen.getByText(/Перенесено карток: 2/)).toBeInTheDocument();
    expect(screen.getByText(/прийомів: 2/)).toBeInTheDocument();
  });

  it('AC-F-090 / REQ-F-042: подвійне натискання «Підтвердити об’єднання» надсилає один запит', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const api = adminApi({
      'POST /clients/:id/merges': async () => {
        await gate;
        return { body: { keptClientId: KEPT.id, duplicateClientId: DUP.id, mergedAt: '2026-12-22T10:00:00Z', movedPets: 2, movedAppointments: 2 } };
      },
    });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    const confirm = within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' });
    await user.dblClick(confirm);
    expect(api.callsTo('POST', /merges/)).toHaveLength(1);
    release();
    expect(await screen.findByText(/Профілі об’єднано/)).toBeInTheDocument();
    expect(api.callsTo('POST', /merges/)).toHaveLength(1);
  });

  it('AC-F-090 / BDD-066: merge_preview_stale оновлює наслідки, закриває діалог і вимагає нового підтвердження', async () => {
    let previews = 0;
    const api = adminApi({
      'GET /clients/:id/merge-preview': () => {
        previews += 1;
        return { body: preview({ previewDigest: `digest-${previews}`, appointmentsByStatus: { Підтверджено: previews, Скасований: 1 } }) };
      },
      'POST /clients/:id/merges': { status: 409, body: { code: 'merge_preview_stale', message: 'Стан профілів змінився після перегляду.' } },
    });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' }));
    expect(await screen.findByText(/Стан профілів змінився/)).toBeInTheDocument();
    await waitFor(() => expect(previews).toBe(2));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText(/Підтверджено.{0,5}2/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' })).not.toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' }));
    expect(api.callsTo('POST', /merges/)[1]?.body).toMatchObject({ previewDigest: 'digest-2' });
  });

  it('AC-F-090: інша помилка 409 показується повідомленням сервера; профілі лишаються необ’єднаними', async () => {
    const api = adminApi({ 'POST /clients/:id/merges': { status: 409, body: { code: 'merge_profile_archived', message: 'Профіль уже архівовано.' } } });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' }));
    expect(await screen.findByText('Профіль уже архівовано.')).toBeInTheDocument();
    expect(screen.queryByText(/Профілі об’єднано/)).toBeNull();
  });
});

describe('F11 REQ-F-090 негативна перевірка документа (окрема дія)', () => {
  const negativeApi = (extra: Record<string, Handler> = {}) =>
    adminApi({ 'POST /clients/:id/merges': { status: 409, body: { code: 'identity_not_confirmed', message: 'Особу не підтверджено.' } }, ...extra });

  it('AC-F-090 / BDD-073: «Зафіксувати негативну перевірку» доступна лише з причиною й вибором «Особу не підтверджено»', async () => {
    const api = negativeApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    const button = screen.getByRole('button', { name: 'Зафіксувати негативну перевірку' });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Причина об’єднання'), 'Особу не підтверджено при зверненні');
    expect(button).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Документ перевірено/ }));
    expect(button).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /Особу не підтверджено/ }));
    expect(button).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Об’єднати профілі' })).toBeDisabled();
  });

  it('AC-F-090 / BDD-073: дія без діалогу незворотності надсилає результат negative; показується, що об’єднання не виконано', async () => {
    const api = negativeApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await user.type(screen.getByLabelText('Причина об’єднання'), 'Особу не підтверджено при зверненні');
    await user.click(screen.getByRole('radio', { name: /Особу не підтверджено/ }));
    await user.click(screen.getByRole('button', { name: 'Зафіксувати негативну перевірку' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Об’єднання не виконано/);
    expect(screen.queryByRole('dialog')).toBeNull();
    const posts = api.callsTo('POST', '/clients/c-kept/merges');
    expect(posts).toHaveLength(1);
    // confirmIrreversible: true потрібне за схемою контракту ClientMergeInput для будь-якого результату.
    expect(posts[0]?.body).toEqual({
      duplicateClientId: DUP.id,
      reason: 'Особу не підтверджено при зверненні',
      documentCheckResult: 'negative',
      confirmIrreversible: true,
      previewDigest: 'digest-1',
      idempotencyKey: expect.stringMatching(/\S+/),
    });
    expect(screen.queryByText(/Профілі об’єднано/)).toBeNull();
  });

  it('AC-F-090 / REQ-F-042: подвійне натискання «Зафіксувати негативну перевірку» надсилає один запит', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const api = negativeApi({
      'POST /clients/:id/merges': async () => {
        await gate;
        return { status: 409, body: { code: 'identity_not_confirmed', message: 'Особу не підтверджено.' } };
      },
    });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await user.type(screen.getByLabelText('Причина об’єднання'), 'Особу не підтверджено при зверненні');
    await user.click(screen.getByRole('radio', { name: /Особу не підтверджено/ }));
    await user.dblClick(screen.getByRole('button', { name: 'Зафіксувати негативну перевірку' }));
    expect(api.callsTo('POST', /merges/)).toHaveLength(1);
    release();
    expect(await screen.findByRole('status')).toHaveTextContent(/Об’єднання не виконано/);
    expect(api.callsTo('POST', /merges/)).toHaveLength(1);
  });

  it('AC-F-090 / REQ-NF-014: причина негативної перевірки не потрапляє в постійне сховище браузера', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const api = negativeApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await user.type(screen.getByLabelText('Причина об’єднання'), 'Таємна-причина-888');
    await user.click(screen.getByRole('radio', { name: /Особу не підтверджено/ }));
    await user.click(screen.getByRole('button', { name: 'Зафіксувати негативну перевірку' }));
    await screen.findByRole('status');
    expect(setItem.mock.calls.flat().join(' ')).not.toContain('Таємна-причина-888');
    setItem.mockRestore();
  });
});

describe('F11 REQ-F-090 сховище браузера і доступність', () => {
  it('AC-F-090 / REQ-NF-014: введені дані не потрапляють у localStorage, sessionStorage та IndexedDB', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const open = vi.fn();
    vi.stubGlobal('indexedDB', { open });
    const api = adminApi();
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user, 'Таємна-причина-777');
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Розумію, що операція незворотна' }));
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити об’єднання' }));
    await screen.findByText(/Профілі об’єднано/);
    expect(setItem.mock.calls.flat().join(' ')).not.toMatch(/Таємна-причина-777|\+380|digest/);
    expect(JSON.stringify({ ...localStorage })).not.toContain('Таємна-причина-777');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('Таємна-причина-777');
    expect(open).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    setItem.mockRestore();
  });

  it('AC-F-090 / REQ-NF-001: екран і діалог без порушень доступності (axe)', async () => {
    const api = adminApi({
      'GET /clients/:id/merge-preview': { body: preview({ warnings: [{ code: 'possible_duplicate_pets', message: 'Є картки з однаковою кличкою й видом.' }] }) },
    });
    const { user } = renderAs('administrator', api, PATH);
    await openPreview(user);
    await fillForm(user);
    expect(await axe(document.body)).toHaveNoViolations();
    await user.click(screen.getByRole('button', { name: 'Об’єднати профілі' }));
    await screen.findByRole('dialog');
    expect(await axe(document.body)).toHaveNoViolations();
    cleanup();
  });
});
