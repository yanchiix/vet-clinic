import type { Handlers } from '../../app.ts';
import { ApiError } from '../../shared/errors.ts';
import { forbidden, requireAdministrator, requireStaff } from '../access/authorization.ts';
import { endAllStaffSessions } from '../access/sessions.ts';
import type { ModuleDeps } from '../deps.ts';
import { PASSWORD_LINK_TTL, issuePasswordLinkRow } from './password-links.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNIQUE_VIOLATION = '23505';

export const staffNotFound = () => new ApiError(404, 'not_found', 'Ресурс не знайдено.');
/** Ідентифікатор, якого не може бути в БД, означає відсутній ресурс. */
export const isStaffId = (value: string) => UUID.test(value);

const ACCOUNT_COLUMNS = ['id', 'login', 'role', 'blocked'] as const;

const invalidRequest = (path: string, rule: string) =>
  new ApiError(400, 'invalid_request', 'Запит не відповідає вимогам.', { issues: [{ in: 'body', path, rule }] });
const deletionBlocked = (blockingRelations: string[]) =>
  new ApiError(409, 'deletion_blocked', 'Запис має пов’язані дані і не може бути видалений.', { blockingRelations });

export function createAccountHandlers(deps: ModuleDeps): Handlers {
  return {
    // REQ-F-012, REQ-F-013, REQ-F-018: лише адміністратор; пароль не задається (REQ-F-014)
    async createStaffAccount(request, reply) {
      requireAdministrator(request);
      const { login, role } = request.body as { login: string; role: 'administrator' | 'veterinarian' };
      try {
        const account = await deps.db
          .insertInto('staff_account')
          .values({ login, role, password_hash: null, created_at: deps.clock.now().toString() })
          .returning(ACCOUNT_COLUMNS)
          .executeTakeFirstOrThrow();
        return reply.status(201).send(account);
      } catch (error) {
        // Унікальність логіна без регістру забезпечує індекс БД, зокрема при одночасних запитах.
        if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
          throw new ApiError(409, 'login_taken', 'Логін уже використовується.');
        }
        throw error;
      }
    },

    // REQ-F-014: нове посилання скасовує попереднє
    async createStaffPasswordLink(request, reply) {
      requireAdministrator(request);
      const { staffId } = request.params as { staffId: string };
      if (!isStaffId(staffId)) throw staffNotFound();
      const now = deps.clock.now();
      const link = await deps.db.transaction().execute(async (trx) => {
        // Блокування рядка впорядковує одночасні видачі: чинним лишається одне посилання.
        const staff = await trx.selectFrom('staff_account').select('id').where('id', '=', staffId).forUpdate().executeTakeFirst();
        if (!staff) throw staffNotFound();
        return issuePasswordLinkRow(trx, staffId, now, PASSWORD_LINK_TTL);
      });
      return reply.status(201).send(link);
    },

    // REQ-F-077: лише адміністратор; без паролів і посилань
    async listStaffAccounts(request, reply) {
      requireAdministrator(request);
      const { role, blocked } = request.query as { role?: 'administrator' | 'veterinarian'; blocked?: boolean };
      let query = deps.db.selectFrom('staff_account').select(ACCOUNT_COLUMNS).orderBy('login');
      if (role !== undefined) query = query.where('role', '=', role);
      if (blocked !== undefined) query = query.where('blocked', '=', blocked);
      return reply.status(200).send({ items: await query.execute() });
    },

    // REQ-F-077, REQ-NF-015: адміністратор — будь-який запис, інший працівник — лише власний
    async getStaffAccount(request, reply) {
      const actor = requireStaff(request);
      const { staffId } = request.params as { staffId: string };
      if (actor.role !== 'administrator' && actor.id !== staffId) throw forbidden();
      if (!isStaffId(staffId)) throw staffNotFound();
      const account = await deps.db.selectFrom('staff_account').select(ACCOUNT_COLUMNS).where('id', '=', staffId).executeTakeFirst();
      if (!account) throw staffNotFound();
      return reply.status(200).send(account);
    },

    // REQ-F-015–018: блокування завершує сеанси; роль незмінна; захист адміністративного доступу
    async changeStaffAccountAvailability(request, reply) {
      const actor = requireAdministrator(request);
      const { staffId } = request.params as { staffId: string };
      const body = request.body as Record<string, unknown>;
      const extra = Object.keys(body).find((key) => key !== 'blocked');
      if (extra !== undefined) throw invalidRequest(`/${extra}`, 'immutable');
      const blocked = body['blocked'] as boolean;
      if (!isStaffId(staffId)) throw staffNotFound();
      if (blocked && staffId === actor.id) throw forbidden('self_block_forbidden', 'Не можна заблокувати власний обліковий запис.');

      const now = deps.clock.now();
      const account = await deps.db.transaction().execute(async (trx) => {
        // Усі адміністратори блокуються в одному порядку: одночасні блокування виконуються
        // послідовно, і кожне бачить результат попереднього (REQ-F-017).
        const admins = await trx
          .selectFrom('staff_account')
          .select(['id', 'blocked', 'password_hash'])
          .where('role', '=', 'administrator')
          .orderBy('id')
          .forUpdate()
          .execute();
        if (!admins.some((a) => a.id === actor.id && !a.blocked)) {
          throw new ApiError(401, 'unauthorized', 'Потрібен вхід.');
        }
        const target = await trx.selectFrom('staff_account').select(['id', 'role']).where('id', '=', staffId).forUpdate().executeTakeFirst();
        if (!target) throw staffNotFound();
        if (blocked && target.role === 'administrator') {
          // Працездатний адміністратор: не заблокований і вже встановив пароль.
          const remaining = admins.filter((a) => a.id !== staffId && !a.blocked && a.password_hash !== null);
          if (remaining.length === 0) {
            throw forbidden('last_administrator_protected', 'Не можна заблокувати останнього працездатного адміністратора.');
          }
        }
        const updated = await trx
          .updateTable('staff_account')
          .set({ blocked })
          .where('id', '=', staffId)
          .returning(ACCOUNT_COLUMNS)
          .executeTakeFirstOrThrow();
        if (blocked) await endAllStaffSessions(trx, staffId, now);
        return updated;
      });
      return reply.status(200).send(account);
    },

    // REQ-F-078, REQ-F-086: лише помилково створений запис без пароля; слід видалення
    async deleteStaffAccount(request, reply) {
      const actor = requireAdministrator(request);
      const { staffId } = request.params as { staffId: string };
      const { reason } = request.query as { reason: string };
      if (!isStaffId(staffId)) throw staffNotFound();
      const now = deps.clock.now();
      await deps.db.transaction().execute(async (trx) => {
        const target = await trx
          .selectFrom('staff_account')
          .select(['id', 'password_hash'])
          .where('id', '=', staffId)
          .forUpdate()
          .executeTakeFirst();
        if (!target) throw staffNotFound();
        const blocking = [
          ...(staffId === actor.id ? ['self'] : []),
          ...(target.password_hash !== null ? ['password'] : []),
        ];
        if (blocking.length > 0) throw deletionBlocked(blocking);
        await trx
          .insertInto('deletion_trail')
          .values({ object_type: 'staff_account', object_id: staffId, author_id: actor.id, deleted_at: now.toString(), reason })
          .execute();
        // Посилання видаляються каскадно: чинне посилання анулюється, логін звільняється.
        await trx.deleteFrom('staff_account').where('id', '=', staffId).execute();
      });
      return reply.status(204).send();
    },
  };
}
