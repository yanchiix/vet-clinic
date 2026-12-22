/**
 * @fileoverview Профілі клієнтів: створення, пошук, редагування, видалення помилкових.
 */

import type { FastifyRequest } from 'fastify';
import type { Handlers } from '../../app.ts';
import { isUniqueViolation } from '../../shared/db.ts';
import { ApiError, clientArchived, deletionBlocked, forbidden, invalidRequest, notFound } from '../../shared/errors.ts';
import { isUuid, requirePhone } from '../../shared/input.ts';
import { isVeterinarian, requireAdministrator } from '../access/authorization.ts';
import type { ModuleDeps } from '../deps.ts';
import { CLIENT_INVITATION_TTL, issueInvitationRow } from './invitations.ts';

export const phoneTaken = () => new ApiError(409, 'phone_already_registered', 'Цей номер уже належить профілю клієнта.');

const PROFILE_COLUMNS = ['id', 'first_name', 'last_name', 'phone', 'email', 'merged_into'] as const;
/** Поля, які змінює звичайне редагування; телефон — лише REQ-F-008 і REQ-F-009 (REQ-F-011). */
const EDITABLE_FIELDS = ['firstName', 'lastName', 'email'];

export interface PetSummary {
  id: string;
  name: string;
  species: string;
  deceased: boolean;
  ownershipClosed: boolean;
}

/** Профіль у форматі `ClientProfile`; перелік тварин — для читання профілю (REQ-F-021, REQ-F-034). */
export function toClientProfile(
  row: { id: string; first_name: string; last_name: string; phone: string; email: string | null; merged_into?: string | null },
  pets: PetSummary[] = [],
) {
  const base = { id: row.id, firstName: row.first_name, lastName: row.last_name, phone: row.phone, email: row.email, pets };
  // `mergedInto` лише в архівного профілю після об’єднання (ADD-003, REQ-F-089).
  return row.merged_into ? { ...base, mergedInto: row.merged_into } : base;
}

/**
 * REQ-NF-015: клієнт — лише власний профіль (інакше 403, навіть якщо профілю немає);
 * для `edit` працівник має бути адміністратором (ветеринар не редагує, REQ-F-011).
 */
function authorizeProfileAccess(request: FastifyRequest, clientId: string, mode: 'read' | 'edit'): void {
  const actor = request.actor;
  if (actor.type === 'client') {
    if (actor.id !== clientId) throw forbidden();
    return;
  }
  if (actor.type !== 'staff') throw forbidden();
  if (mode === 'edit' && actor.role !== 'administrator') throw forbidden();
}

export function createClientProfileHandlers(deps: ModuleDeps): Handlers {
  const findProfile = (clientId: string) =>
    deps.db.selectFrom('client_profile').select(PROFILE_COLUMNS).where('id', '=', clientId).executeTakeFirst();

  /** Картки, де клієнт — поточний власник; позначки смерті й припинення опіки — з F07. */
  const listPets = async (clientId: string): Promise<PetSummary[]> => {
    const rows = await deps.db
      .selectFrom('pet')
      .select(['id', 'name', 'species'])
      .where('current_owner_id', '=', clientId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({ ...row, deceased: false, ownershipClosed: false }));
  };

  return {
    // REQ-F-001, REQ-F-002, REQ-F-004: лише адміністратор; без пошти, тварин і доступу для входу
    async createClientProfile(request, reply) {
      requireAdministrator(request);
      const body = request.body as { firstName: string; lastName: string; phone: string; email?: string };
      const phone = requirePhone(body.phone, '/phone');
      try {
        const profile = await deps.db
          .insertInto('client_profile')
          .values({
            first_name: body.firstName,
            last_name: body.lastName,
            phone,
            email: body.email ?? null,
            password_hash: null,
            created_at: deps.clock.now().toString(),
          })
          .returning(PROFILE_COLUMNS)
          .executeTakeFirstOrThrow();
        return reply.status(201).send(toClientProfile(profile));
      } catch (error) {
        // Один номер — один профіль: унікальний індекс БД, зокрема при одночасних запитах.
        if (isUniqueViolation(error)) throw phoneTaken();
        throw error;
      }
    },

    // REQ-NF-015: клієнт — власний профіль; адміністратор і ветеринар — будь-який (REQ-F-034)
    async getClientProfile(request, reply) {
      const { clientId } = request.params as { clientId: string };
      authorizeProfileAccess(request, clientId, 'read');
      if (!isUuid(clientId)) throw notFound();
      const profile = await findProfile(clientId);
      if (!profile) throw notFound();
      // Архівний профіль ветеринару не показується (REQ-F-089).
      if (profile.merged_into !== null && isVeterinarian(request.actor)) throw notFound();
      return reply.status(200).send(toClientProfile(profile, await listPets(clientId)));
    },

    // REQ-F-011: клієнт — власні ім’я, прізвище, пошта; адміністратор — на прохання клієнта
    async updateClientProfile(request, reply) {
      const { clientId } = request.params as { clientId: string };
      authorizeProfileAccess(request, clientId, 'edit');
      const body = request.body as { firstName?: string; lastName?: string; email?: string | null };
      const extra = Object.keys(body).find((key) => !EDITABLE_FIELDS.includes(key));
      if (extra !== undefined) throw invalidRequest([{ in: 'body', path: `/${extra}`, rule: 'not_editable' }]);
      if (!isUuid(clientId)) throw notFound();
      const profile = await deps.db
        .updateTable('client_profile')
        .set({
          ...(body.firstName === undefined ? {} : { first_name: body.firstName }),
          ...(body.lastName === undefined ? {} : { last_name: body.lastName }),
          ...(body.email === undefined ? {} : { email: body.email }),
        })
        .where('id', '=', clientId)
        .where('merged_into', 'is', null)
        .returning(PROFILE_COLUMNS)
        .executeTakeFirst();
      if (!profile) {
        // Архівний профіль не змінюється (REQ-F-089).
        if (await findProfile(clientId)) throw clientArchived();
        throw notFound();
      }
      return reply.status(200).send(toClientProfile(profile, await listPets(clientId)));
    },

    // REQ-F-076, REQ-F-086: лише помилково створений профіль без пароля; слід видалення
    async deleteClientProfile(request, reply) {
      const actor = requireAdministrator(request);
      const { clientId } = request.params as { clientId: string };
      const { reason } = request.query as { reason: string };
      if (!isUuid(clientId)) throw notFound();
      const now = deps.clock.now();
      await deps.db.transaction().execute(async (trx) => {
        const target = await trx
          .selectFrom('client_profile')
          .select(['id', 'password_hash', 'merged_into'])
          .where('id', '=', clientId)
          .forUpdate()
          .executeTakeFirst();
        if (!target) throw notFound();
        const blocking: string[] = [];
        if (target.password_hash !== null) blocking.push('password');
        // Профіль із слідом об’єднання (архівний або залишуваний) не видаляється (ADD-003).
        const merge = await trx
          .selectFrom('client_merge')
          .select('id')
          .where((eb) => eb.or([eb('kept_client_id', '=', clientId), eb('duplicate_client_id', '=', clientId)]))
          .limit(1)
          .executeTakeFirst();
        if (target.merged_into !== null || merge) blocking.push('merges');
        const pet = await trx.selectFrom('pet').select('id').where('current_owner_id', '=', clientId).limit(1).executeTakeFirst();
        if (pet) blocking.push('pets');
        const appointment = await trx.selectFrom('appointment').select('id').where('client_id', '=', clientId).limit(1).executeTakeFirst();
        if (appointment) blocking.push('appointments');
        if (blocking.length > 0) throw deletionBlocked(blocking);
        // Слід без імені й телефону (REQ-F-086).
        await trx
          .insertInto('deletion_trail')
          .values({ object_type: 'client_profile', object_id: clientId, author_id: actor.id, deleted_at: now.toString(), reason })
          .execute();
        // Запрошення, сеанси й операції відновлення видаляються каскадно; номер звільняється.
        await trx.deleteFrom('client_profile').where('id', '=', clientId).execute();
      });
      return reply.status(204).send();
    },

    // REQ-F-004: лише профілю без пароля; 24 години; нове скасовує попереднє; без надсилання
    async createClientInvitation(request, reply) {
      requireAdministrator(request);
      const { clientId } = request.params as { clientId: string };
      if (!isUuid(clientId)) throw notFound();
      const now = deps.clock.now();
      const link = await deps.db.transaction().execute(async (trx) => {
        // Блокування рядка впорядковує одночасні видачі: чинним лишається одне посилання.
        const client = await trx
          .selectFrom('client_profile')
          .select(['id', 'password_hash', 'merged_into'])
          .where('id', '=', clientId)
          .forUpdate()
          .executeTakeFirst();
        if (!client) throw notFound();
        if (client.merged_into !== null) throw clientArchived();
        if (client.password_hash !== null) {
          throw forbidden('client_already_activated', 'Профіль уже має пароль; запрошення не видається.');
        }
        return issueInvitationRow(trx, clientId, now, CLIENT_INVITATION_TTL);
      });
      return reply.status(201).send(link);
    },
  };
}
