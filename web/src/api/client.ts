/**
 * @fileoverview HTTP-клієнт інтерфейсу: Bearer-токен, розбір помилок `ApiError`, без кешу й cookie.
 */

import { ApiError } from './errors.ts';

export interface ApiClientOptions {
  fetch: typeof fetch;
  getToken: () => string | undefined;
  onUnauthorized: () => void;
  baseUrl?: string;
}
export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | undefined>;
  /** Для входу й публічних операцій: 401 означає помилку облікових даних, а не завершення сеансу. */
  public?: boolean;
  /** Готове тіло (multipart); Content-Type виставляє браузер. */
  form?: FormData;
  /** Токен для запиту, якого ще немає в сеансі (щойно виданий при вході). */
  token?: string;
  /** Відповідь як Blob (завантаження вкладень). */
  blob?: boolean;
}
export interface ApiClient {
  request<T = unknown>(method: string, path: string, options?: RequestOptions): Promise<T>;
}

/**
 * Створює клієнт HTTP API.
 * @param options - `fetch`, джерело токена та реакція на завершення сеансу.
 * @returns об’єкт з методом `request`, що кидає {@link ApiError} для відповідей поза 2xx (`status` 0 — немає з’єднання).
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const base = options.baseUrl ?? '';
  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== '') params.set(k, v);
    const url = `${base}${path}${params.size > 0 ? `?${params}` : ''}`;
    const headers = new Headers();
    const token = opts.public ? undefined : (opts.token ?? options.getToken());
    if (token) headers.set('authorization', `Bearer ${token}`);
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.body !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(opts.body);
    }
    let response: Response;
    try {
      response = await options.fetch(url, { method, headers, ...(body === undefined ? {} : { body }), credentials: 'omit', cache: 'no-store' });
    } catch {
      throw new ApiError(0, 'network_error', 'Немає з’єднання із сервером.');
    }
    if (response.ok) {
      if (response.status === 204) return undefined as T;
      if (opts.blob) return (await response.blob()) as T;
      const text = await response.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
    let code = 'unexpected_error';
    let message = 'Несподівана помилка.';
    try {
      const parsed = (await response.json()) as { code?: unknown; message?: unknown };
      if (typeof parsed.code === 'string') code = parsed.code;
      if (typeof parsed.message === 'string') message = parsed.message;
    } catch {
      /* не-JSON відповідь лишається unexpected_error */
    }
    if (response.status === 401 && token && !opts.public && !opts.token) options.onUnauthorized();
    throw new ApiError(response.status, code, message);
  }
  return { request };
}
