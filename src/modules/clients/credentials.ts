/**
 * @fileoverview Зміна номера й самостійне відновлення пароля клієнта (REQ-F-007, REQ-F-008).
 */

import type { Handlers } from '../../app.ts';
import { isUniqueViolation } from '../../shared/db.ts';
import { forbidden } from '../../shared/errors.ts';
import { requirePassword, requirePhone } from '../../shared/input.ts';
import { hashPassword, verifyPassword } from '../../shared/passwords.ts';
import { endAllClientSessions } from '../access/client-sessions.ts';
import { requireClient } from '../access/authorization.ts';
import { claimCodeRequest, codeInvalid, codeRequested, consumeCode, issueCode, verifyCode } from '../access/sms-codes.ts';
import type { ModuleDeps } from '../deps.ts';
import { phoneTaken } from './profiles.ts';

/** Самостійне відновлення пароля (REQ-F-007) і зміна номера клієнтом (REQ-F-008); обидва завершують сеанси (REQ-F-010). */
export function createClientCredentialHandlers(deps: ModuleDeps): Handlers {
  /** Активований профіль (з паролем) за номером; профіль без пароля відновлення не має. */
  const findActivated = (phone: string) =>
    deps.db
      .selectFrom('client_profile')
      .select(['id', 'password_hash'])
      .where('phone', '=', phone)
      .where('password_hash', 'is not', null)
      .where('merged_into', 'is', null)
      .executeTakeFirst();

  return {
    // REQ-F-007, REQ-F-006: відповідь не розкриває, чи є профіль; правило 60 с — для будь-якого номера
    async requestClientPasswordReset(request, reply) {
      const { phone: raw } = request.body as { phone: string };
      const phone = requirePhone(raw, '/phone');
      await claimCodeRequest(deps.db, 'password_reset', phone, deps.clock.now());
      const profile = await findActivated(phone);
      if (profile) await issueCode(deps, { purpose: 'password_reset', subject: profile.id, phone });
      return reply.status(202).send(codeRequested());
    },

    // REQ-F-007, REQ-F-010: новий пароль лише з правильним чинним кодом; усі сеанси завершуються
    async confirmClientPasswordReset(request, reply) {
      const body = request.body as { phone: string; code: string; newPassword: string };
      const phone = requirePhone(body.phone, '/phone');
      requirePassword(body.newPassword, '/newPassword');
      const profile = await findActivated(phone);
      if (!profile) throw codeInvalid();
      const codeId = await verifyCode(deps, { purpose: 'password_reset', subject: profile.id, phone }, body.code);
      const passwordHash = await hashPassword(body.newPassword);
      const now = deps.clock.now();
      await deps.db.transaction().execute(async (trx) => {
        await consumeCode(trx, codeId, now);
        await trx.updateTable('client_profile').set({ password_hash: passwordHash }).where('id', '=', profile.id).execute();
        await endAllClientSessions(trx, profile.id, now);
      });
      return reply.status(204).send();
    },

    // REQ-F-008: код на новий номер; вільність номера перевіряється під час збереження (тлумачення 10)
    async requestClientPhoneChangeCode(request, reply) {
      const actor = requireClient(request);
      const { newPhone: raw } = request.body as { newPhone: string };
      const newPhone = requirePhone(raw, '/newPhone');
      await claimCodeRequest(deps.db, 'phone_change', actor.id, deps.clock.now());
      await issueCode(deps, { purpose: 'phone_change', subject: actor.id, phone: newPhone });
      return reply.status(202).send(codeRequested());
    },

    // REQ-F-008, REQ-F-010: поточний пароль + код нового номера; до успіху діє старий номер
    async changeClientPhone(request, reply) {
      const actor = requireClient(request);
      const body = request.body as { currentPassword: string; newPhone: string; code: string };
      const newPhone = requirePhone(body.newPhone, '/newPhone');
      const profile = await deps.db.selectFrom('client_profile').select('password_hash').where('id', '=', actor.id).executeTakeFirst();
      if (!profile?.password_hash || !(await verifyPassword(profile.password_hash, body.currentPassword))) {
        throw forbidden('current_password_invalid', 'Поточний пароль неправильний.');
      }
      // Контракт changeClientPhone не декларує 410: неприйнятий код — 400 (рішення Human, варіант Б).
      const codeId = await verifyCode(deps, { purpose: 'phone_change', subject: actor.id, phone: newPhone }, body.code, 400);
      const now = deps.clock.now();
      try {
        await deps.db.transaction().execute(async (trx) => {
          await consumeCode(trx, codeId, now, 400);
          // Унікальність перевіряє індекс БД під час збереження, зокрема при одночасних змінах.
          await trx.updateTable('client_profile').set({ phone: newPhone }).where('id', '=', actor.id).execute();
          await endAllClientSessions(trx, actor.id, now);
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw phoneTaken();
        throw error;
      }
      return reply.status(204).send();
    },
  };
}
