/**
 * @fileoverview Залежності, які передаються предметним модулям (БД, годинник, SMS, файли).
 */

import type { Kysely } from 'kysely';
import type { FileStorage, SmsGateway } from '../integrations/ports.ts';
import type { Clock } from '../shared/clock.ts';
import type { Database } from '../shared/db.ts';

export interface SmsDeps {
  gateway: SmsGateway;
  /** Секрет HMAC для збережених кодів (DEP-005). */
  codeSecret: string;
  /** Граничне очікування відповіді сервісу (REQ-NF-006). */
  timeoutMs: number;
  /** Джерело шестизначних кодів: CSPRNG; у тестах — детерміноване. */
  nextCode: () => string;
}

export interface ModuleDeps {
  db: Kysely<Database>;
  clock: Clock;
  sms: SmsDeps;
  files: FileStorage;
}
