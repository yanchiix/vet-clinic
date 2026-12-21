import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, invalidRequest, notFound, unauthorized, type ValidationIssue } from './errors.ts';

/** Зводить будь-яку помилку до задекларованої в контракті відповіді `ApiError`. */
export function toApiError(error: FastifyError | Error): ApiError {
  if (error instanceof ApiError) return error;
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
