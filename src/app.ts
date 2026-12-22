/**
 * @fileoverview Збирання Fastify-застосунку з контракту `api/openapi.yaml`: маршрути, схеми безпеки, журнал дій.
 */

import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance, type RouteHandlerMethod } from 'fastify';
import openapiGlue from 'fastify-openapi-glue';
import type { Kysely } from 'kysely';
import YAML from 'yaml';
import { unavailableFileStorage, unavailableSmsGateway, type FileStorage, type SmsGateway } from './integrations/ports.ts';
import type { Clock } from './shared/clock.ts';
import type { Database } from './shared/db.ts';
import { ApiError, unauthorized } from './shared/errors.ts';
import { errorHandler, notFoundHandler } from './shared/http-errors.ts';
import type { AppLogger } from './shared/logging.ts';
import { createModules } from './modules/index.ts';
import { registerUploads, type Upload } from './modules/medical/uploads.ts';

export type Handlers = Record<string, RouteHandlerMethod>;

/** Хто виконує дію; для журналу дій і перевірки прав (заповнюється автентифікацією з F01). */
export type Actor = { type: 'anonymous' } | { type: 'client'; id: string } | { type: 'staff'; id: string; role: 'administrator' | 'veterinarian' };

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
    /** Ідентифікатор сеансу, яким автентифіковано запит (для виходу). */
    sessionId: string | undefined;
    errorCode: string | undefined;
    /** Тіло запиту до приведення типів схемою (рядок «2020» не є числом); не журналюється. */
    submittedBody: unknown;
    /** Файли й частини multipart-запиту (F05); розбираються до перевірки схеми. */
    upload: Upload | undefined;
  }
  interface FastifyContextConfig {
    operationId?: string;
  }
}

export interface AppDeps {
  logger: AppLogger;
  clock: Clock;
  db?: Kysely<Database>;
  /** SMS-шлюз і секрет HMAC для кодів (DEP-005); граничне очікування — REQ-NF-006. */
  sms?: SmsGateway;
  smsCodeSecret?: string;
  smsTimeoutMs?: number;
  /** Джерело шестизначних SMS-кодів (REQ-F-006); у тестах — детерміноване. */
  smsCodes?: () => string;
  /** Сховище файлів вкладень (F05); без нього збереження вкладень завершується помилкою. */
  files?: FileStorage;
  /** Обробники операцій за operationId (модулі або тестові підміни). */
  handlers?: Handlers;
}

export const CONTRACT_PATH = join(import.meta.dirname, '..', 'api', 'openapi.yaml');

function notImplemented(operationId: string): RouteHandlerMethod {
  return async () => {
    throw new ApiError(501, 'not_implemented', `Операцію ${operationId} ще не реалізовано.`);
  };
}

/** Схема без реалізованої перевірки не приймає жодного токена (fail closed). */
async function denyAll(): Promise<void> {
  throw unauthorized();
}

/** REQ-NF-006: граничне очікування відповіді SMS-сервісу. */
export const SMS_TIMEOUT_MS = 10_000;

/** Шестизначний код із CSPRNG (DEP-005). */
const randomSmsCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

function smsDeps(deps: AppDeps) {
  if (!deps.smsCodeSecret) throw new Error('Для модулів потрібен smsCodeSecret (SMS_CODE_SECRET)');
  return {
    gateway: deps.sms ?? unavailableSmsGateway,
    codeSecret: deps.smsCodeSecret,
    timeoutMs: deps.smsTimeoutMs ?? SMS_TIMEOUT_MS,
    nextCode: deps.smsCodes ?? randomSmsCode,
  };
}

/**
 * Збирає застосунок: маршрути й валідація запитів — з api/openapi.yaml за operationId.
 * @param deps - залежності; без `db` модулі не підключаються, операції відповідають `501`.
 * @returns Fastify-застосунок без виклику `listen`.
 * @throws Error, якщо задано `db`, але не задано `smsCodeSecret`.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const specification = YAML.parse(readFileSync(CONTRACT_PATH, 'utf8'));
  const modules = deps.db ? createModules({ db: deps.db, clock: deps.clock, sms: smsDeps(deps), files: deps.files ?? unavailableFileStorage }) : undefined;
  const handlers = { ...modules?.handlers, ...deps.handlers };
  const app = Fastify({
    loggerInstance: deps.logger as FastifyBaseLogger,
    // Стандартні записи Fastify вимкнено: журнал дій пише власний хук onResponse.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    // `additionalProperties: false` у контракті означає 400, а не мовчазне відсікання зайвих полів (ADD-003).
    ajv: { customOptions: { strict: false, removeAdditional: false } },
    serializerOpts: { ajv: { strict: false } },
  });

  app.decorateRequest('actor', null as never);
  app.decorateRequest('sessionId', undefined);
  app.decorateRequest('errorCode', undefined);
  app.decorateRequest('submittedBody', undefined);
  app.decorateRequest('upload', undefined);
  // Розбір multipart іде першим: далі hook submittedBody і перевірка схеми бачать уже сформоване тіло.
  await registerUploads(app);
  app.addHook('preValidation', async (request) => {
    if (request.body !== null && typeof request.body === 'object') request.submittedBody = structuredClone(request.body);
  });
  app.addHook('onRequest', async (request) => {
    request.actor = { type: 'anonymous' };
  });
  // Журнал дій: один запис на кожен запит, без тіл, заголовків і query-рядків.
  app.addHook('onResponse', async (request, reply) => {
    deps.logger.info(
      {
        requestId: request.id,
        operationId: request.routeOptions.config.operationId,
        method: request.method,
        route: request.routeOptions.url,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime * 100) / 100,
        actor: request.actor,
        errorCode: request.errorCode,
      },
      'request',
    );
  });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  await app.register(openapiGlue, {
    specification,
    // Типи плагіна вимагають повних RouteOptions, хоча method і url він додає сам.
    operationResolver: ((operationId: string) => ({
      handler: handlers[operationId] ?? notImplemented(operationId),
      config: { operationId },
    })) as never,
    securityHandlers: {
      ClientAuth: modules?.securityHandlers.ClientAuth ?? denyAll,
      StaffAuth: modules?.securityHandlers.StaffAuth ?? denyAll,
    },
  });
  return app;
}
