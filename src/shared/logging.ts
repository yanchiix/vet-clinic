/**
 * @fileoverview Структурований журнал pino з маскуванням секретів (REQ-NF-014).
 */

import { pino, type DestinationStream, type Logger } from 'pino';

export type AppLogger = Logger;

/** Ключі, значення яких ніколи не записуються в журнал (REQ-NF-014). */
export const SENSITIVE_LOG_KEYS = ['password', 'currentPassword', 'newPassword', 'token', 'authorization', 'secret', 'smsCode'];

export const REDACTED = '[REDACTED]';

const REDACT_PATHS = [
  ...SENSITIVE_LOG_KEYS,
  ...SENSITIVE_LOG_KEYS.map((key) => `*.${key}`),
  'body',
  '*.body',
  'headers',
  '*.headers',
];

export interface LoggerOptions {
  level: string;
  destination: DestinationStream;
}

/** Структурований JSON-журнал дій системи (docs/architecture.md, розділ 6). */
export function createLogger(options: LoggerOptions): AppLogger {
  return pino(
    {
      level: options.level,
      base: { service: 'vet-clinic' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: REDACT_PATHS, censor: REDACTED },
    },
    options.destination,
  );
}
