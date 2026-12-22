import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const argon2Async = promisify(argon2);

/** Параметри Argon2id за DEP-005: m=19456 КіБ, t=2, p=1, сіль 16 байт. */
const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } as const;
const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** Межі пароля в кодових точках Unicode, без нормалізації й обрізання (REQ-NF-010). */
export const PASSWORD_MIN_CODE_POINTS = 15;
export const PASSWORD_MAX_CODE_POINTS = 128;

/**
 * Чи довжина пароля в кодових точках Unicode в межах REQ-NF-010.
 * @param password - пароль без нормалізації й обрізання.
 */
export function isAcceptablePassword(password: string): boolean {
  const length = [...password].length;
  return length >= PASSWORD_MIN_CODE_POINTS && length <= PASSWORD_MAX_CODE_POINTS;
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

async function derive(password: string, salt: Buffer, memory: number, passes: number, parallelism: number): Promise<Buffer> {
  return argon2Async('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: salt,
    memory,
    passes,
    parallelism,
    tagLength: PARAMS.tagLength,
  });
}

/**
 * Односторонній хеш у форматі PHC; відкритий пароль ніде не зберігається (REQ-NF-014).
 * @param password - пароль без нормалізації.
 * @returns рядок `$argon2id$v=19$m=…,t=…,p=…$сіль$хеш`.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, PARAMS.memory, PARAMS.passes, PARAMS.parallelism);
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(key)}`;
}

/**
 * Порівнює пароль із PHC-рядком Argon2id за сталий час.
 * @param phc - збережений хеш; параметри беруться з нього.
 * @param password - введений пароль.
 * @returns `false` і для пошкодженого рядка PHC.
 */
export async function verifyPassword(phc: string, password: string): Promise<boolean> {
  const match = PHC.exec(phc);
  if (!match) return false;
  const [, m, t, p, salt, hash] = match as unknown as [string, string, string, string, string, string];
  const expected = Buffer.from(hash, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), Number(m), Number(t), Number(p));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
