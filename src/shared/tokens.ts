import { createHash, randomBytes } from 'node:crypto';

/** Секрет посилання чи сеансу: 32 випадкові байти base64url (DEP-005). */
export function newSecretToken(): string {
  return randomBytes(32).toString('base64url');
}

/** У БД зберігається лише SHA-256 від токена (REQ-NF-014). */
export function hashSecretToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
