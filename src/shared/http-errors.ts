/**
 * @fileoverview Перетворення помилок Fastify на відповіді схеми `ApiError`.
 */

import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import * as openapiGlue from 'fastify-openapi-glue';
import type { SecurityError } from 'fastify-openapi-glue';
import { isArchivedClientViolation } from './db.ts';
import { ApiError, clientArchived, invalidRequest, notFound, unauthorized, type ValidationIssue } from './errors.ts';

/** Клас помилки схем безпеки плагіна (типи плагіна оголошують його лише як тип). */
const SecurityErrorClass = (openapiGlue as unknown as { SecurityError: abstract new (...args: never[]) => SecurityError }).SecurityError;

/** Зводить будь-яку помилку до задекларованої в контракті відповіді `ApiError`. */
export function toApiError(error: FastifyError | Error): ApiError {
  if (error instanceof ApiError) return error;
  // Тригер БД не дозволяє посилатися на архівний профіль клієнта (ADD-003, REQ-F-089).
  if (isArchivedClientViolation(error)) return clientArchived();
  if (error instanceof SecurityErrorClass) {
    // Жодна схема безпеки не пройшла. Чинний токен іншої ролі — 403; збій перевірки
    // (наприклад, БД) не маскується під 401; інакше — 401.
    const failures: unknown[] = error.errors ?? [];
    const unexpected = failures.find((e) => !(e instanceof ApiError));
    if (unexpected !== undefined) return new ApiError(500, 'internal_error', 'Внутрішня помилка сервера.');
    return failures.find((e): e is ApiError => e instanceof ApiError && e.statusCode === 403) ?? unauthorized();
  }
  const err = error as FastifyError & { validationContext?: string };
  if (err.validation) {
    // Лише місце й правило: значення з запиту можуть містити секрети чи персональні дані.
    const issues = err.validation.map((v): ValidationIssue => {
      const missing = (v.params as { missingProperty?: string } | undefined)?.missingProperty;
      return { in: err.validationContext ?? 'request', path: missing ? `${v.instancePath}/${missing}` : v.instancePath, rule: v.keyword };
    });
    return invalidRequest(issues);
  }
  if (err.name === 'SecurityError' || err.statusCode === 401) return unauthorized();
  if (err.statusCode === 413) return new ApiError(413, 'payload_too_large', 'Розмір запиту перевищує допустимий.');
  if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
    // Некоректний JSON, непідтримуваний тип вмісту тощо.
    return invalidRequest();
  }
  return new ApiError(500, 'internal_error', 'Внутрішня помилка сервера.');
}

export async function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const apiError = toApiError(error);
  // Стек журналюється лише для справжніх збоїв; 501 — очікуваний стан розробки.
  if (apiError.statusCode === 500) request.log.error({ err: error }, 'internal error');
  request.errorCode = apiError.code;
  await reply.status(apiError.statusCode).send(apiError.toBody());
}

export async function notFoundHandler(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const error = notFound();
  request.errorCode = error.code;
  await reply.status(error.statusCode).send(error.toBody());
}
