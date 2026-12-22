/**
 * @fileoverview Видача, перевірка та споживання SMS-кодів (REQ-F-006, DEP-005).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Temporal } from '@js-temporal/polyfill';
import { sql, type Kysely } from 'kysely';
import type { SmsSendResult } from '../../integrations/ports.ts';
import { toDate } from '../../shared/clock.ts';
import type { Database, PendingRegistration, SmsCodePurpose } from '../../shared/db.ts';
import { ApiError } from '../../shared/errors.ts';
import type { ModuleDeps } from '../deps.ts';

/** REQ-F-006: строк дії коду, кількість спроб, мінімальний інтервал повтору. */
export const SMS_CODE_TTL = { minutes: 5 } as const;
export const SMS_CODE_MAX_FAILURES = 5;
export const SMS_CODE_RETRY_SECONDS = 60;

/** Код прив’язаний до дії, суб’єкта (номер, профіль чи операція відновлення) і номера-адресата. */
export interface CodeScope {
  purpose: SmsCodePurpose;
  subject: string;
  phone: string;
}

/**
 * Неправильний, прострочений, використаний, замінений, чужий код або вичерпані спроби.
 * Зазвичай `410` (ExpiredCode); операції, де контракт не декларує `410`, передають `400`.
 */
export type CodeRejectStatus = 400 | 410;
export const codeInvalid = (status: CodeRejectStatus = 410) =>
  new ApiError(status, 'code_invalid', 'Код недійсний або його строк дії завершився.');
const retryTooEarly = () =>
  new ApiError(400, 'code_retry_too_early', 'Повторний код можна запросити пізніше.', { retryAfterSeconds: SMS_CODE_RETRY_SECONDS });
const smsUnconfirmed = () =>
  new ApiError(502, 'sms_unconfirmed', 'Надіслати код не вдалося або надсилання не підтверджене. Повторіть запит пізніше.');

/** `202`: сервіс прийняв запит на надсилання (це не означає доставки, REQ-F-073). */
export const codeRequested = () => ({ status: 'requested' as const, retryAfterSeconds: SMS_CODE_RETRY_SECONDS });

/** Зберігається лише HMAC-SHA-256(секрет, дія ‖ суб’єкт ‖ номер ‖ код) — DEP-005, REQ-NF-014. */
function codeHmac(secret: string, scope: CodeScope, code: string): string {
  return createHmac('sha256', secret).update([scope.purpose, scope.subject, scope.phone, code].join('\u0000'), 'utf8').digest('hex');
}

/**
 * Правило 60 секунд для дії й суб’єкта; діє й після збою надсилання (REQ-F-073).
 * Атомарне: з одночасних запитів проходить лише один.
 */
export async function claimCodeRequest(db: Kysely<Database>, purpose: SmsCodePurpose, subject: string, now: Temporal.Instant): Promise<void> {
  const earliest = now.subtract({ seconds: SMS_CODE_RETRY_SECONDS }).toString();
  const { rows } = await sql<{ subject: string }>`
    INSERT INTO sms_code_request AS r (purpose, subject, last_requested_at) VALUES (${purpose}, ${subject}, ${now.toString()})
    ON CONFLICT (purpose, subject) DO UPDATE SET last_requested_at = EXCLUDED.last_requested_at
      WHERE r.last_requested_at <= ${earliest}::timestamptz
    RETURNING r.subject`.execute(db);
  if (rows.length === 0) throw retryTooEarly();
}

async function sendWithTimeout(deps: ModuleDeps, phone: string, text: string): Promise<SmsSendResult> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<SmsSendResult>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'timeout' }), deps.sms.timeoutMs);
  });
  try {
    return await Promise.race([deps.sms.gateway.send(phone, text), timeout]);
  } catch {
    return { status: 'rejected' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Видає новий код (попередній для дії й суб’єкта скасовується) і надсилає його на номер.
 * Правило 60 секунд має бути вже перевірене `claimCodeRequest`. Якщо сервіс відхилив
 * запит або не відповів за 10 секунд, код скасовується й повертається `502`.
 */
export async function issueCode(deps: ModuleDeps, scope: CodeScope, registration?: PendingRegistration): Promise<void> {
  const now = deps.clock.now();
  const code = deps.sms.nextCode();
  const { id } = await deps.db.transaction().execute(async (trx) => {
    await trx
      .updateTable('sms_code')
      .set({ revoked_at: now.toString() })
      .where('purpose', '=', scope.purpose)
      .where('subject', '=', scope.subject)
      .where('used_at', 'is', null)
      .where('revoked_at', 'is', null)
      .execute();
    return trx
      .insertInto('sms_code')
      .values({
        purpose: scope.purpose,
        subject: scope.subject,
        phone: scope.phone,
        code_hmac: codeHmac(deps.sms.codeSecret, scope, code),
        registration: registration ? JSON.stringify(registration) : null,
        created_at: now.toString(),
        expires_at: now.add(SMS_CODE_TTL).toString(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  });

  const result = await sendWithTimeout(deps, scope.phone, `Код підтвердження: ${code}. Нікому його не повідомляйте.`);
  if (result.status !== 'accepted') {
    await deps.db.updateTable('sms_code').set({ revoked_at: now.toString() }).where('id', '=', id).where('used_at', 'is', null).execute();
    throw smsUnconfirmed();
  }
}

/**
 * Перевіряє код без використання: повертає ідентифікатор чинного коду або `410`.
 * Неправильний код зараховується як спроба (окремою транзакцією, щоб лічильник зберігся).
 */
export async function verifyCode(deps: ModuleDeps, scope: CodeScope, code: string, rejectStatus: CodeRejectStatus = 410): Promise<string> {
  const now = deps.clock.now();
  const matched = await deps.db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom('sms_code')
      .select(['id', 'phone', 'code_hmac', 'expires_at', 'failed_attempts'])
      .where('purpose', '=', scope.purpose)
      .where('subject', '=', scope.subject)
      .where('used_at', 'is', null)
      .where('revoked_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row || row.expires_at <= toDate(now) || row.failed_attempts >= SMS_CODE_MAX_FAILURES) return undefined;
    const expected = Buffer.from(row.code_hmac, 'hex');
    const actual = Buffer.from(codeHmac(deps.sms.codeSecret, scope, code), 'hex');
    if (row.phone === scope.phone && timingSafeEqual(expected, actual)) return row.id;
    await trx.updateTable('sms_code').set({ failed_attempts: row.failed_attempts + 1 }).where('id', '=', row.id).execute();
    return undefined;
  });
  if (!matched) throw codeInvalid(rejectStatus);
  return matched;
}

/**
 * Використовує перевірений код у транзакції дії: умовне оновлення, тож з одночасних
 * підтверджень одним кодом діє лише перше. Повертає дані реєстрації, якщо вони є.
 */
export async function consumeCode(
  trx: Kysely<Database>,
  codeId: string,
  now: Temporal.Instant,
  rejectStatus: CodeRejectStatus = 410,
): Promise<{ registration: PendingRegistration | null }> {
  const used = await trx
    .updateTable('sms_code')
    .set({ used_at: now.toString() })
    .where('id', '=', codeId)
    .where('used_at', 'is', null)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', toDate(now))
    .where('failed_attempts', '<', SMS_CODE_MAX_FAILURES)
    .returning('registration')
    .executeTakeFirst();
  if (!used) throw codeInvalid(rejectStatus);
  return used;
}
