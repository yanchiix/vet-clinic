import { vi } from 'vitest';

export interface RecordedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  rawBody: BodyInit | null | undefined;
}
export type Reply = { status?: number; body?: unknown };
export type Handler = Reply | ((call: RecordedCall, params: Record<string, string>) => Reply | Promise<Reply>);

/** Імітація REST API за маршрутами `METHOD /шлях/:параметр`; невідомий маршрут → 599 і запис у unmatched. */
export function createFakeApi(routes: Record<string, Handler> = {}) {
  const calls: RecordedCall[] = [];
  const unmatched: string[] = [];
  const table = new Map<string, Handler>(Object.entries(routes));

  const match = (method: string, path: string): [Handler, Record<string, string>] | undefined => {
    for (const [key, handler] of table) {
      const [m, pattern] = key.split(' ') as [string, string];
      if (m !== method) continue;
      const names: string[] = [];
      const regex = new RegExp('^' + pattern.replace(/:([A-Za-z]+)/g, (_s, n: string) => (names.push(n), '([^/]+)')) + '$');
      const found = regex.exec(path);
      if (found) return [handler, Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(found[i + 1]!)]))];
    }
    return undefined;
  };

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: RecordedCall = { method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers, rawBody: init?.body };
    calls.push(call);
    const found = match(method, url.pathname);
    if (!found) {
      unmatched.push(`${method} ${url.pathname}`);
      return new Response(JSON.stringify({ code: 'not_found', message: 'Не знайдено.' }), { status: 599 });
    }
    const [handler, params] = found;
    const reply = typeof handler === 'function' ? await handler(call, params) : handler;
    const status = reply.status ?? 200;
    if (status === 204 || reply.body === undefined) return new Response(null, { status });
    return new Response(JSON.stringify(reply.body), { status, headers: { 'content-type': 'application/json' } });
  });

  return {
    fetch: fetchImpl as unknown as typeof fetch,
    calls,
    unmatched,
    on(key: string, handler: Handler) {
      table.set(key, handler);
    },
    callsTo(method: string, pathPattern: RegExp | string) {
      return calls.filter((c) => c.method === method && (typeof pathPattern === 'string' ? c.path === pathPattern : pathPattern.test(c.path)));
    },
  };
}
export type FakeApi = ReturnType<typeof createFakeApi>;

export const ids = { client: 'client-1', admin: 'staff-admin', vet: 'staff-vet', pet: 'pet-1', vet2: 'staff-vet-2' };

/** Базові маршрути сеансу для трьох ролей. */
export function sessionRoutes(role: 'client' | 'administrator' | 'veterinarian'): Record<string, Handler> {
  const userId = role === 'client' ? ids.client : role === 'administrator' ? ids.admin : ids.vet;
  return {
    'POST /auth/client-sessions': { body: { accessToken: 'tok-client', tokenType: 'Bearer' } },
    'POST /auth/staff-sessions': { body: { accessToken: `tok-${role}`, tokenType: 'Bearer' } },
    'GET /auth/sessions/current': { body: { userId, role, idleTimeoutMinutes: role === 'client' ? 1440 : 30 } },
    'DELETE /auth/sessions/current': { status: 204 },
  };
}
