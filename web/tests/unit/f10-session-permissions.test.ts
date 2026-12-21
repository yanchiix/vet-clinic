import { describe, expect, it, vi } from 'vitest';
import { canOpenPath, homePathFor, navigationFor } from '../../src/auth/permissions.ts';
import { createSessionStore } from '../../src/auth/session.ts';

describe('F10 REQ-NF-012, REQ-NF-014: сеанс лише в пам’яті', () => {
  it('зберігає, повідомляє підписників і очищає', () => {
    const store = createSessionStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.get()).toBeUndefined();
    store.set({ token: 't', role: 'client', userId: 'c1' });
    expect(store.get()).toEqual({ token: 't', role: 'client', userId: 'c1' });
    store.clear();
    expect(store.get()).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('не пише токен у постійні сховища браузера', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const store = createSessionStore();
    store.set({ token: 'секретний-токен', role: 'veterinarian', userId: 'v1' });
    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(JSON.stringify({ ...localStorage })).not.toContain('секретний-токен');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('секретний-токен');
    setItem.mockRestore();
    cookie.mockRestore();
  });

  it('відписка припиняє сповіщення', () => {
    const store = createSessionStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    store.set({ token: 't', role: 'client', userId: 'c1' });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('F10 REQ-F-018, REQ-F-054: навігація за роллю (лише зручність; захист — на сервері)', () => {
  it('початкові сторінки ролей', () => {
    expect(homePathFor('client')).toBe('/cabinet');
    expect(homePathFor('veterinarian')).toBe('/staff/vet');
    expect(homePathFor('administrator')).toBe('/staff/admin');
  });

  it('кожна роль бачить лише власну область', () => {
    for (const [role, prefix] of [['client', '/cabinet'], ['veterinarian', '/staff/vet'], ['administrator', '/staff/admin']] as const) {
      const nav = navigationFor(role);
      expect(nav.length).toBeGreaterThan(0);
      for (const item of nav) {
        expect(item.path.startsWith(prefix)).toBe(true);
        expect(item.label).toMatch(/[а-яіїєґ]/i);
      }
    }
  });

  it('адміністратор не має медичних розділів у навігації (REQ-F-054, REQ-F-064)', () => {
    for (const item of navigationFor('administrator')) {
      expect(item.path).not.toMatch(/medical|record|referral|recommend/i);
      expect(item.label).not.toMatch(/медичн|історі|направлен|рекомендац/i);
    }
  });

  it('canOpenPath: ролі не заходять у чужі області; публічні сторінки відкриті всім', () => {
    expect(canOpenPath('client', '/cabinet/pets/p1')).toBe(true);
    expect(canOpenPath('client', '/staff/vet')).toBe(false);
    expect(canOpenPath('client', '/staff/admin/staff')).toBe(false);
    expect(canOpenPath('veterinarian', '/staff/vet/pets/p1')).toBe(true);
    expect(canOpenPath('veterinarian', '/staff/admin')).toBe(false);
    expect(canOpenPath('veterinarian', '/cabinet')).toBe(false);
    expect(canOpenPath('administrator', '/staff/admin/staff')).toBe(true);
    expect(canOpenPath('administrator', '/staff/vet')).toBe(false);
    expect(canOpenPath(undefined, '/cabinet')).toBe(false);
    expect(canOpenPath(undefined, '/staff/admin')).toBe(false);
    for (const open of ['/', '/login', '/staff/login', '/register', '/forgot-password', '/invitation', '/staff/password']) {
      expect(canOpenPath(undefined, open)).toBe(true);
    }
  });
});
