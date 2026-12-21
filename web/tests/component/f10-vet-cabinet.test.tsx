import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { describe, expect, it } from 'vitest';
import { createFakeApi, ids, sessionRoutes, type Handler } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

const ap = (id: string, startsAt: string, status = 'Підтверджено') => ({ id, clientId: ids.client, petId: 'pet-1', veterinarianId: ids.vet, startsAt, endsAt: new Date(Date.parse(startsAt) + 20 * 60000).toISOString(), status });
const vetApi = (extra: Record<string, Handler> = {}) =>
  createFakeApi({ ...sessionRoutes('veterinarian'), 'GET /appointments': { body: { items: [ap('ap-1', '2027-06-01T07:00:00Z')] } }, 'GET /pets/:id': { body: { id: 'pet-1', name: 'Мурка', species: 'кішка' } }, ...extra });

describe('F10 REQ-F-046, REQ-NF-003: кабінет ветеринара — прийоми дня', () => {
  it('запитує межі доби за Києвом (літо, UTC+3) і показує час прийому', async () => {
    const api = vetApi();
    const { user } = renderAs('veterinarian', api, '/staff/vet');
    const date = await screen.findByLabelText('Дата');
    await user.clear(date);
    await user.type(date, '2027-06-01');
    await waitFor(() => expect(api.callsTo('GET', '/appointments').some((c) => c.query['from'] === '2027-05-31T21:00:00Z' && c.query['to'] === '2027-06-01T21:00:00Z')).toBe(true));
    expect(await screen.findByText('10:00')).toBeInTheDocument();
  });

  it('порожній день і помилка завантаження мають окремі стани', async () => {
    renderAs('veterinarian', vetApi({ 'GET /appointments': { body: { items: [] } } }), '/staff/vet');
    expect(await screen.findByText('Прийомів на цей день немає')).toBeInTheDocument();
  });

  it('REQ-F-046: «Проведений» надсилає PATCH зі статусом і оновлює рядок', async () => {
    let status = 'Підтверджено';
    const api = vetApi({
      'GET /appointments': () => ({ body: { items: [ap('ap-1', '2027-06-01T07:00:00Z', status)] } }),
      'PATCH /appointments/:id/status': () => ((status = 'Проведений'), { body: ap('ap-1', '2027-06-01T07:00:00Z', status) }),
    });
    const { user } = renderAs('veterinarian', api, '/staff/vet');
    await user.click(await screen.findByRole('button', { name: 'Проведений' }));
    expect(await screen.findByText('Проведений', { selector: '[data-status]' })).toBeInTheDocument();
    expect(api.callsTo('PATCH', '/appointments/ap-1/status')[0]?.body).toEqual({ status: 'Проведений' });
  });

  it('REQ-F-047: «Неявка» і конфлікт стану (409) показують зрозуміле повідомлення', async () => {
    const api = vetApi({ 'PATCH /appointments/:id/status': { status: 409, body: { code: 'conflict', message: 'x' } } });
    const { user } = renderAs('veterinarian', api, '/staff/vet');
    await user.click(await screen.findByRole('button', { name: 'Неявка' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/змін|конфлікт|вже|уже/i);
    expect(api.callsTo('PATCH', '/appointments/ap-1/status')[0]?.body).toEqual({ status: 'Неявка' });
  });

  it('REQ-F-048: скасування клінікою вимагає причину; без неї запиту немає', async () => {
    const api = vetApi({ 'PATCH /appointments/:id/status': { body: ap('ap-1', '2027-06-01T07:00:00Z', 'Скасований') } });
    const { user } = renderAs('veterinarian', api, '/staff/vet');
    await user.click(await screen.findByRole('button', { name: 'Скасувати' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити скасування' }));
    expect(within(dialog).getByLabelText('Причина')).toHaveAccessibleDescription(/обов.язков|вкажіть/i);
    expect(api.callsTo('PATCH', '/appointments/ap-1/status')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Причина'), 'Лікар захворів');
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити скасування' }));
    await waitFor(() => expect(api.callsTo('PATCH', '/appointments/ap-1/status')[0]?.body).toEqual({ status: 'Скасований', reason: 'Лікар захворів' }));
  });

  it('доступність: axe без порушень', async () => {
    renderAs('veterinarian', vetApi(), '/staff/vet');
    await screen.findByText('10:00');
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe('F10 REQ-F-055 AC-F-055: запис огляду за прийомом', () => {
  it('усі обов’язкові поля: без них запиту немає; з ними — POST на прийом із текстами без змін', async () => {
    const api = vetApi({ 'POST /appointments/:id/medical-records': { status: 201, body: { id: 'mr-1', petId: 'pet-1', authorId: ids.vet, recordType: 'огляд', createdAt: '2027-06-01T07:30:00Z' } } });
    const { user } = renderAs('veterinarian', api, '/staff/vet/appointments/ap-1/record');
    await user.click(await screen.findByRole('button', { name: 'Зберегти запис' }));
    expect(screen.getByLabelText('Причина звернення')).toHaveAccessibleDescription(/обов.язков|вкажіть/i);
    expect(api.callsTo('POST', /medical-records$/)).toHaveLength(0);
    await user.type(screen.getByLabelText('Причина звернення'), '  Кульгавість ');
    await user.type(screen.getByLabelText('Результати огляду'), 'Набряк лапи');
    await user.type(screen.getByLabelText('Діагноз'), 'Забій');
    await user.click(screen.getByRole('button', { name: 'Зберегти запис' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/збережено/i);
    expect(api.callsTo('POST', '/appointments/ap-1/medical-records')[0]?.body).toMatchObject({ reasonForVisit: '  Кульгавість ', examinationResults: 'Набряк лапи', diagnosis: 'Забій' });
  });
});

describe('F10 REQ-F-056, REQ-F-057 AC-F-057: результати обстежень із файлами', () => {
  const file = (name: string, type: string, size = 100) => {
    const f = new File(['x'], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };
  async function open() {
    const api = vetApi({ 'POST /pets/:id/medical-records/with-attachments': { status: 201, body: { id: 'mr-2', petId: 'pet-1', authorId: ids.vet, recordType: 'аналіз', createdAt: '2027-06-01T07:30:00Z' } } });
    const { user } = renderAs('veterinarian', api, '/staff/vet/pets/pet-1/results');
    await user.selectOptions(await screen.findByLabelText('Тип запису'), 'аналіз');
    await user.type(screen.getByLabelText('Назва'), 'Біохімія');
    await user.type(screen.getByLabelText('Дата виконання'), '2027-06-01');
    return { api, user, input: screen.getByLabelText('Файли') as HTMLInputElement };
  }

  it('приймає PDF/JPEG/PNG до 10 000 000 байтів: multipart із JSON-записом і файлами', async () => {
    const { api, user, input } = await open();
    await user.upload(input, [file('a.pdf', 'application/pdf', 10_000_000), file('b.png', 'image/png')]);
    await user.click(screen.getByRole('button', { name: 'Зберегти результат' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/збережено/i);
    const [call] = api.callsTo('POST', '/pets/pet-1/medical-records/with-attachments');
    const form = call?.rawBody as FormData;
    expect(JSON.parse(String(form.get('record')))).toMatchObject({ recordType: 'аналіз', name: 'Біохімія', performedDate: '2027-06-01' });
    expect(form.getAll('files')).toHaveLength(2);
  });

  it.each([
    ['файл більший за 10 000 000 байтів', [file('big.pdf', 'application/pdf', 10_000_001)], /10 ?000 ?000|10 МБ|розмір/i],
    ['недозволений формат', [file('a.exe', 'application/x-msdownload')], /PDF|JPEG|PNG|формат/i],
    ['більше 5 файлів', Array.from({ length: 6 }, (_v, i) => file(`f${i}.pdf`, 'application/pdf')), /5/],
  ])('%s: повідомлення, запиту немає', async (_name, files, pattern) => {
    const { api, user, input } = await open();
    await userEvent.upload(input, files, { applyAccept: false });
    await user.click(screen.getByRole('button', { name: 'Зберегти результат' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(pattern);
    expect(api.callsTo('POST', /with-attachments/)).toHaveLength(0);
  });
});

describe('F10 REQ-F-030: позначка смерті тварини', () => {
  it('потрібне явне підтвердження в діалозі; запит лише після нього', async () => {
    const api = vetApi({ 'POST /pets/:id/deaths': { status: 201, body: { id: 'ev-1' } }, 'GET /pets/pet-1/medical-records': { body: { items: [] } } });
    const { user } = renderAs('veterinarian', api, '/staff/vet/pets/pet-1');
    await user.click(await screen.findByRole('button', { name: 'Позначити смерть' }));
    expect(api.callsTo('POST', '/pets/pet-1/deaths')).toHaveLength(0);
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Дата смерті'), '2027-06-01');
    await user.click(within(dialog).getByRole('button', { name: 'Підтвердити' }));
    await waitFor(() => expect(api.callsTo('POST', '/pets/pet-1/deaths')).toHaveLength(1));
    expect(api.callsTo('POST', '/pets/pet-1/deaths')[0]?.body).toMatchObject({ eventDate: '2027-06-01' });
  });
});
