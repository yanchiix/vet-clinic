import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../src/api/client.ts';
import { ApiError } from '../../src/api/errors.ts';
import { messageFor } from '../../src/api/messages.ts';

function json(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function setup(reply: () => Response | Promise<Response>, token: string | null = 'tok-1') {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => reply());
  const onUnauthorized = vi.fn();
  const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch, getToken: () => token ?? undefined, onUnauthorized });
  return { client, fetchMock, onUnauthorized };
}

describe('F10 REQ-NF-015: API-клієнт', () => {
  it('додає Bearer-токен і розбирає JSON', async () => {
    const { client, fetchMock } = setup(() => json(200, { items: [] }));
    await expect(client.request('GET', '/pets/pet-1')).resolves.toEqual({ items: [] });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tok-1');
  });

  it('без токена не надсилає Authorization; cookie не передаються', async () => {
    const { client, fetchMock } = setup(() => json(200, {}), null);
    await client.request('GET', '/pets/pet-1');
    const [, init] = fetchMock.mock.calls[0]!;
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    expect(init?.credentials).toBe('omit');
  });

  it('серіалізує query без порожніх значень і кодує тіло JSON', async () => {
    const { client, fetchMock } = setup(() => json(201, { id: 'a' }));
    await client.request('POST', '/appointments', { body: { petId: 'p' }, query: { date: '2027-01-05', veterinarianId: undefined } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('/appointments?date=2027-01-05');
    expect(init?.body).toBe(JSON.stringify({ petId: 'p' }));
    expect(new Headers(init?.headers).get('content-type')).toMatch(/application\/json/);
  });

  it('204 повертає undefined', async () => {
    const { client } = setup(() => json(204));
    await expect(client.request('DELETE', '/auth/sessions/current')).resolves.toBeUndefined();
  });

  it('помилка API → ApiError зі статусом, кодом і повідомленням', async () => {
    const { client } = setup(() => json(409, { code: 'schedule_conflict', message: 'Час зайнятий.' }));
    const error = await client.request('POST', '/appointments', { body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'schedule_conflict', message: 'Час зайнятий.' });
  });

  it('не-JSON відповідь і збій мережі → ApiError з окремими кодами, без повторних спроб', async () => {
    const html = setup(() => new Response('<html>502</html>', { status: 502 }));
    await expect(html.client.request('GET', '/pets/p')).rejects.toMatchObject({ status: 502, code: 'unexpected_error' });
    const down = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(down.client.request('GET', '/pets/p')).rejects.toMatchObject({ code: 'network_error' });
    expect(down.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('401 із токеном → onUnauthorized (сеанс завершено)', async () => {
    const { client, onUnauthorized } = setup(() => json(401, { code: 'unauthorized', message: 'x' }));
    await expect(client.request('GET', '/pets/p')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('401 публічної операції (вхід) не завершує сеанс', async () => {
    const { client, onUnauthorized } = setup(() => json(401, { code: 'unauthorized', message: 'x' }), null);
    await expect(client.request('POST', '/auth/client-sessions', { body: {}, public: true })).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('403 і 404 не завершують сеанс', async () => {
    for (const status of [403, 404]) {
      const { client, onUnauthorized } = setup(() => json(status, { code: 'forbidden', message: 'x' }));
      await expect(client.request('GET', '/pets/p')).rejects.toMatchObject({ status });
      expect(onUnauthorized).not.toHaveBeenCalled();
    }
  });
});

describe('F10 REQ-NF-001: повідомлення про помилки українською', () => {
  const cases: [number, string, RegExp][] = [
    [400, 'invalid_request', /перевір|некоректн|невірн/i],
    [401, 'unauthorized', /сеанс|увійд/i],
    [403, 'forbidden', /прав|доступ/i],
    [404, 'not_found', /не знайдено/i],
    [409, 'conflict', /змін|конфлікт|вже|уже/i],
    [409, 'schedule_conflict', /зайнят|час/i],
    [409, 'deletion_blocked', /видал/i],
    [409, 'last_administrator_protected', /адміністратор/i],
    [409, 'self_block_forbidden', /себе|власн/i],
    [429, 'login_locked', /пізніше/i],
    [502, 'sms_unconfirmed', /SMS/],
    [413, 'payload_too_large', /великий|розмір/i],
    [0, 'network_error', /з’єднан|мереж/i],
    [500, 'unexpected_error', /помилка|спробуйте/i],
  ];
  it.each(cases)('%i %s → зрозуміле повідомлення', (status, code, pattern) => {
    const message = messageFor({ status, code });
    expect(message).toMatch(pattern);
    expect(message).toMatch(/[іїєґа-я]/i);
    expect(message).not.toContain(code);
  });

  it('різні коди дають різні повідомлення, невідомий код — загальне, а не порожнє', () => {
    expect(messageFor({ status: 409, code: 'schedule_conflict' })).not.toBe(messageFor({ status: 409, code: 'deletion_blocked' }));
    expect(messageFor({ status: 418, code: 'something_new' }).length).toBeGreaterThan(10);
  });
});
