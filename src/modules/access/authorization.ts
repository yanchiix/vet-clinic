import type { FastifyRequest } from 'fastify';
import type { Actor } from '../../app.ts';
import { ApiError } from '../../shared/errors.ts';

export type StaffActor = Extract<Actor, { type: 'staff' }>;

export const forbidden = (code = 'forbidden', message = 'Дію заборонено.') => new ApiError(403, code, message);

/** Серверна перевірка ролі для кожного запиту (REQ-NF-015): 403, якщо роль не дозволяє дію. */
export function requireStaff(request: FastifyRequest): StaffActor {
  if (request.actor.type !== 'staff') throw forbidden();
  return request.actor;
}

export function requireAdministrator(request: FastifyRequest): StaffActor {
  const actor = requireStaff(request);
  if (actor.role !== 'administrator') throw forbidden();
  return actor;
}
