import type { Handlers } from '../../app.ts';
import { invalidRequest } from '../../shared/errors.ts';
import { hashPassword, isAcceptablePassword } from '../../shared/passwords.ts';
import { normalizePhone } from '../../shared/phone.ts';
import { claimCodeRequest, codeInvalid, codeRequested, consumeCode, issueCode, verifyCode } from '../access/sms-codes.ts';
import type { ModuleDeps } from '../deps.ts';
import { isUniqueViolation, phoneTaken, toClientProfile } from './profiles.ts';

/** Номер у тілі запиту: нормалізований або `400` (REQ-F-002). */
export function requirePhone(value: string, path: string): string {
  const phone = normalizePhone(value);
  if (!phone) throw invalidRequest([{ in: 'body', path, rule: 'format' }]);
  return phone;
}

/** Пароль за REQ-NF-010 перевіряється до коду: недопустимий пароль не витрачає спробу. */
export function requirePassword(value: string, path: string): void {
  if (!isAcceptablePassword(value)) throw invalidRequest([{ in: 'body', path, rule: 'length' }]);
}

export function createRegistrationHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-003, REQ-F-006, REQ-F-073: код на номер, якого немає в жодному профілі
    async requestClientRegistrationCode(request, reply) {
      const body = request.body as { firstName: string; lastName: string; phone: string; email?: string };
      const phone = requirePhone(body.phone, '/phone');
      const existing = await deps.db.selectFrom('client_profile').select('id').where('phone', '=', phone).executeTakeFirst();
      if (existing) throw phoneTaken();
      await claimCodeRequest(deps.db, 'registration', phone, deps.clock.now());
      await issueCode(
        deps,
        { purpose: 'registration', subject: phone, phone },
        { firstName: body.firstName, lastName: body.lastName, email: body.email ?? null },
      );
      return reply.status(202).send(codeRequested());
    },

    // REQ-F-001, REQ-F-003: профіль без тварини створюється лише після правильного чинного коду
    async confirmClientRegistration(request, reply) {
      const body = request.body as { phone: string; code: string; password: string };
      const phone = requirePhone(body.phone, '/phone');
      requirePassword(body.password, '/password');
      const scope = { purpose: 'registration' as const, subject: phone, phone };
      const codeId = await verifyCode(deps, scope, body.code);
      const passwordHash = await hashPassword(body.password);
      const now = deps.clock.now();
      try {
        const profile = await deps.db.transaction().execute(async (trx) => {
          const { registration } = await consumeCode(trx, codeId, now);
          if (!registration) throw codeInvalid();
          return trx
            .insertInto('client_profile')
            .values({
              first_name: registration.firstName,
              last_name: registration.lastName,
              phone,
              email: registration.email,
              password_hash: passwordHash,
              created_at: now.toString(),
            })
            .returning(['id', 'first_name', 'last_name', 'phone', 'email'])
            .executeTakeFirstOrThrow();
        });
        return reply.status(201).send(toClientProfile(profile));
      } catch (error) {
        // Номер зайнято після видачі коду: наявний профіль не привласнюється (тлумачення 5 — 410).
        if (isUniqueViolation(error)) throw codeInvalid();
        throw error;
      }
    },
  };
}
