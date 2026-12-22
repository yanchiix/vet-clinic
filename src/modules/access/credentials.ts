/**
 * @fileoverview Однакові відмови входу, що не розкривають існування облікового запису.
 */

import type { FastifyRequest } from 'fastify';
import { ApiError } from '../../shared/errors.ts';
import { hashPassword } from '../../shared/passwords.ts';
import { newSecretToken } from '../../shared/tokens.ts';

/** Однакова відповідь для неправильного пароля, неіснуючого запису й запису без пароля. */
export const loginDenied = () => new ApiError(401, 'unauthorized', 'Не вдалося виконати вхід.');
export const loginLocked = () => new ApiError(429, 'login_locked', 'Вхід тимчасово недоступний. Спробуйте пізніше.');

/** Хеш для перевірки неіснуючого запису: час відповіді не розкриває його наявність. */
let dummyHash: Promise<string> | undefined;
export const getDummyHash = () => (dummyHash ??= hashPassword(newSecretToken()));

/** Непрозорий Bearer-токен із заголовка або `undefined`. */
export function bearerToken(request: FastifyRequest): string | undefined {
  return /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '')?.[1];
}
