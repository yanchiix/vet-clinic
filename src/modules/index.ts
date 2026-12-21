import type { FastifyRequest } from 'fastify';
import type { Handlers } from '../app.ts';
import { createSessionHandlers, createStaffAuth } from './access/sessions.ts';
import type { ModuleDeps } from './deps.ts';
import { createAccountHandlers } from './staff/accounts.ts';
import { createPasswordLinkHandlers } from './staff/password-links.ts';

export interface Modules {
  handlers: Handlers;
  /** Перевірка схем безпеки контракту; відсутня схема лишається закритою (fail closed). */
  securityHandlers: { StaffAuth?: (request: FastifyRequest) => Promise<void> };
}

/** Обробники операцій контракту з усіх модулів (додаються функціональними пакетами). */
export function createModules(deps: ModuleDeps): Modules {
  return {
    handlers: { ...createSessionHandlers(deps), ...createPasswordLinkHandlers(deps), ...createAccountHandlers(deps) },
    securityHandlers: { StaffAuth: createStaffAuth(deps) },
  };
}
