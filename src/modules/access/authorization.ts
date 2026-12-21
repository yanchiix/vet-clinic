import type { FastifyRequest } from 'fastify';
import type { Actor } from '../../app.ts';
import { forbidden } from '../../shared/errors.ts';

export type StaffActor = Extract<Actor, { type: 'staff' }>;

/** Серверна перевірка ролі для кожного запиту (REQ-NF-015): 403, якщо роль не дозволяє дію. */
export function requireStaff(request: FastifyRequest): StaffActor {
  if (request.actor.type !== 'staff') throw forbidden();
  return request.actor;
}

export type ClientActor = Extract<Actor, { type: 'client' }>;

export function requireClient(request: FastifyRequest): ClientActor {
  if (request.actor.type !== 'client') throw forbidden();
  return request.actor;
}

export function requireAdministrator(request: FastifyRequest): StaffActor {
  const actor = requireStaff(request);
  if (actor.role !== 'administrator') throw forbidden();
  return actor;
}

export type AdministratorActor = StaffActor & { role: 'administrator' };
export type VeterinarianActor = StaffActor & { role: 'veterinarian' };

/** Єдині предикати ролі: сервер перевіряє її для кожного запиту (REQ-NF-015, REQ-F-018). */
export const isAdministrator = (actor: Actor): actor is AdministratorActor => actor.type === 'staff' && actor.role === 'administrator';
export const isVeterinarian = (actor: Actor): actor is VeterinarianActor => actor.type === 'staff' && actor.role === 'veterinarian';
