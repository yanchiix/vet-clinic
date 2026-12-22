/**
 * @fileoverview Сеанс користувача в пам’яті сторінки (REQ-NF-014).
 */

export type Role = 'client' | 'administrator' | 'veterinarian';
export interface Session {
  token: string;
  role: Role;
  userId: string;
}
/** Сеанс лише в пам’яті сторінки: без постійного сховища браузера (REQ-NF-014). */
export interface SessionStore {
  get(): Session | undefined;
  set(session: Session): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
}
/**
 * @returns сховище сеансу в пам’яті, без постійного сховища браузера (REQ-NF-014).
 */
export function createSessionStore(): SessionStore {
  let current: Session | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: () => current,
    set(session) {
      current = session;
      notify();
    },
    clear() {
      if (current === undefined) return;
      current = undefined;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
