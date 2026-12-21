import type { Temporal } from '@js-temporal/polyfill';
import type { Kysely } from 'kysely';
import type { Handlers } from '../../app.ts';
import type { Database } from '../../shared/db.ts';
import { ApiError } from '../../shared/errors.ts';
import { hashPassword, isAcceptablePassword } from '../../shared/passwords.ts';
import { hashSecretToken, newSecretToken } from '../../shared/tokens.ts';
import { endAllStaffSessions } from '../access/sessions.ts';
import type { ModuleDeps } from '../deps.ts';

/** Строк дії посилання для первинного пароля чи відновлення (REQ-F-014). */
export const PASSWORD_LINK_TTL = { hours: 24 } as const;

/** Скасовує чинне посилання працівника й створює нове; повертає відкритий токен один раз. */
export async function issuePasswordLinkRow(
  db: Kysely<Database>,
  staffId: string,
  now: Temporal.Instant,
  ttl: Temporal.DurationLike,
): Promise<{ token: string; expiresAt: string }> {
  await db
    .updateTable('staff_password_link')
    .set({ revoked_at: now.toString() })
    .where('staff_id', '=', staffId)
    .where('used_at', 'is', null)
    .where('revoked_at', 'is', null)
    .execute();
  const token = newSecretToken();
  const expiresAt = now.add(ttl);
  await db
    .insertInto('staff_password_link')
    .values({
      staff_id: staffId,
      token_hash: hashSecretToken(token),
      created_at: now.toString(),
      expires_at: expiresAt.toString(),
    })
    .execute();
  return { token, expiresAt: new Date(expiresAt.epochMilliseconds).toISOString() };
}

const linkInvalid = () => new ApiError(410, 'link_invalid', 'Посилання недійсне або його строк дії завершився.');

/** Умова чинного посилання: не використане, не замінене, строк `[створення, створення + 24 год)`. */
function openLink(db: Kysely<Database>, tokenHash: string, now: Temporal.Instant) {
  return db
    .selectFrom('staff_password_link')
    .select('staff_id')
    .where('token_hash', '=', tokenHash)
    .where('used_at', 'is', null)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', new Date(now.epochMilliseconds));
}

export function createPasswordLinkHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-014, REQ-F-010, REQ-NF-010: працівник сам установлює пароль; відновлення завершує сеанси
    async setStaffPasswordFromLink(request, reply) {
      const { token, password } = request.body as { token: string; password: string };
      if (!isAcceptablePassword(password)) {
        throw new ApiError(400, 'invalid_request', 'Запит не відповідає вимогам.', {
          issues: [{ in: 'body', path: '/password', rule: 'length' }],
        });
      }
      const tokenHash = hashSecretToken(token);
      const now = deps.clock.now();
      if (!(await openLink(deps.db, tokenHash, now).executeTakeFirst())) throw linkInvalid();

      const passwordHash = await hashPassword(password);
      await deps.db.transaction().execute(async (trx) => {
        // Умовне оновлення: з одночасних використань одного посилання діє лише перше.
        const used = await trx
          .updateTable('staff_password_link')
          .set({ used_at: now.toString() })
          .where('token_hash', '=', tokenHash)
          .where('used_at', 'is', null)
          .where('revoked_at', 'is', null)
          .where('expires_at', '>', new Date(now.epochMilliseconds))
          .returning('staff_id')
          .executeTakeFirst();
        if (!used) throw linkInvalid();
        await trx.updateTable('staff_account').set({ password_hash: passwordHash }).where('id', '=', used.staff_id).execute();
        await endAllStaffSessions(trx, used.staff_id, now);
      });
      return reply.status(204).send();
    },
  };
}
