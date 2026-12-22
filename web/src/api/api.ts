/**
 * @fileoverview Виклики операцій контракту за `operationId`.
 */

import type { ApiClient, RequestOptions } from './client.ts';
import { OPERATIONS_USED, type OperationId } from './operations.ts';

export interface CallOptions extends RequestOptions {
  path?: Record<string, string>;
}
export interface Api {
  call<T = unknown>(operation: OperationId, options?: CallOptions): Promise<T>;
}

/** Виклик за operationId: шлях і метод беруться з контракту, параметри шляху кодуються. */
export function createApi(client: ApiClient): Api {
  return {
    call(operation, options = {}) {
      const { method, path } = OPERATIONS_USED[operation];
      const { path: params = {}, ...rest } = options;
      const resolved = path.replace(/\{(\w+)\}/g, (_m, name: string) => encodeURIComponent(params[name] ?? ''));
      return client.request(method, resolved, rest);
    },
  };
}
