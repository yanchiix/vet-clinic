import type { Temporal } from '@js-temporal/polyfill';
import type { Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database } from '../../shared/db.ts';
import { ApiError, invalidRequest } from '../../shared/errors.ts';
import { hashPassword, isAcceptablePassword } from '../../shared/passwords.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import { endAllClientSessions } from '../access/client-sessions.ts';
import type { ModuleDeps } from '../deps.ts';

/** REQ-F-004: строк дії запрошення. */
export const CLIENT_INVITATION_TTL = { hours: 24 } as const;

/** Скасовує чинне запрошення клієнта й створює нове; відкритий токен повертається один раз. */
export async function issueInvitationRow(
  db: Kysely<Database>,
  clientId: string,
  now: Temporal.Instant,
  ttl: Temporal.DurationLike,
): Promise<{ token: string; expiresAt: string }> {
  await db
    .updateTable('client_invitation')
    .set({ revoked_at: now.toString() })
    .where('client_id', '=', clientId)
    .where('used_at', 'is', null)
    .where('revoked_at', 'is', null)
    .execute();
  const token = newSecretToken();
  const expiresAt = now.add(ttl);
  await db
    .insertInto('client_invitation')
    .values({ client_id: clientId, token_hash: hashSecretToken(token), created_at: now.toString(), expires_at: expiresAt.toString() })
    .execute();
  return { token, expiresAt: toDate(expiresAt).toISOString() };
}

const linkInvalid = () => new ApiError(410, 'link_invalid', 'Посилання недійсне або його строк дії завершився.');

export function createClientInvitationHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-004, REQ-NF-010: клієнт сам установлює пароль до наявного профілю
    async setClientPasswordFromInvitation(request, reply) {
      const { token, password } = request.body as { token: string; password: string };
      if (!isAcceptablePassword(password)) {
        throw invalidRequest([{ in: 'body', path: '/password', rule: 'length' }]);
      }
      const tokenHash = hashSecretToken(token);
      const now = deps.clock.now();
      // Чинне посилання: не використане, не замінене, строк `[створення, створення + 24 год)`.
      const open = () =>
        deps.db
          .selectFrom('client_invitation')
          .select('client_id')
          .where('token_hash', '=', tokenHash)
          .where('used_at', 'is', null)
          .where('revoked_at', 'is', null)
          .where('expires_at', '>', toDate(now));
      if (!(await open().executeTakeFirst())) throw linkInvalid();

      const passwordHash = await hashPassword(password);
      await deps.db.transaction().execute(async (trx) => {
        // Умовне оновлення: з одночасних використань одного посилання діє лише перше.
        const used = await trx
          .updateTable('client_invitation')
          .set({ used_at: now.toString() })
          .where('token_hash', '=', tokenHash)
          .where('used_at', 'is', null)
          .where('revoked_at', 'is', null)
          .where('expires_at', '>', toDate(now))
          .returning('client_id')
          .executeTakeFirst();
        if (!used) throw linkInvalid();
        // Запрошення лише для профілю без пароля: пароль, установлений після видачі посилання
        // (наприклад, особистим відновленням), старе посилання не змінює. Умовне оновлення
        // діє й при одночасних операціях; відмова відкочує використання посилання.
        const activated = await trx
          .updateTable('client_profile')
          .set({ password_hash: passwordHash })
          .where('id', '=', used.client_id)
          .where('password_hash', 'is', null)
          .returning('id')
          .executeTakeFirst();
        if (!activated) throw linkInvalid();
        await endAllClientSessions(trx, used.client_id, now);
      });
      return reply.status(204).send();
    },
  };
}
