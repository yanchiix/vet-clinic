import { sql } from 'kysely';
import type { ModuleDeps } from '../deps.ts';
import { PASSWORD_LINK_TTL, issuePasswordLinkRow } from './password-links.ts';

export interface FirstAdministrator {
  staffId: string;
  passwordLink: { token: string; expiresAt: string };
}

export class SetupRejectedError extends Error {}

/**
 * Початкове налаштування (REQ-F-012): створює першого адміністратора й одноразове
 * посилання для встановлення пароля (REQ-F-014). Пароль адміністратор задає сам.
 * Відмовляє, якщо в системі вже є будь-який робочий обліковий запис; прихованого
 * чи аварійного входу не створює (OPEN-003).
 */
export async function createFirstAdministrator(deps: Pick<ModuleDeps, 'db' | 'clock'>, login: string): Promise<FirstAdministrator> {
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await sql`LOCK TABLE staff_account IN SHARE ROW EXCLUSIVE MODE`.execute(trx);
    const existing = await trx.selectFrom('staff_account').select('id').limit(1).executeTakeFirst();
    if (existing) throw new SetupRejectedError('Початкове налаштування вже виконано.');

    const { id } = await trx
      .insertInto('staff_account')
      .values({ login, role: 'administrator', password_hash: null, created_at: now.toString() })
      .returning('id')
      .executeTakeFirstOrThrow();
    const passwordLink = await issuePasswordLinkRow(trx, id, now, PASSWORD_LINK_TTL);
    return { staffId: id, passwordLink };
  });
}
