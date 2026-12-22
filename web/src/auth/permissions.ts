/**
 * @fileoverview Навігація й доступні розділи за роллю.
 */

import type { Role } from './session.ts';

export interface NavItem {
  path: string;
  label: string;
}
const HOME: Record<Role, string> = { client: '/cabinet', veterinarian: '/staff/vet', administrator: '/staff/admin' };
export function homePathFor(role: Role): string {
  return HOME[role];
}
const NAV: Record<Role, NavItem[]> = {
  client: [
    { path: '/cabinet', label: 'Мій кабінет' },
    { path: '/cabinet/appointments/new', label: 'Записатися на прийом' },
  ],
  veterinarian: [{ path: '/staff/vet', label: 'Прийоми' }, { path: '/staff/vet/pets', label: 'Пошук тварин' }],
  administrator: [
    { path: '/staff/admin', label: 'Клієнти' },
    { path: '/staff/admin/pets', label: 'Тварини' },
    { path: '/staff/admin/appointments', label: 'Прийоми' },
    { path: '/staff/admin/schedule', label: 'Розклад' },
    { path: '/staff/admin/staff', label: 'Працівники' },
  ],
};
/**
 * @returns пункти меню кабінету для ролі.
 */
export function navigationFor(role: Role): NavItem[] {
  return NAV[role];
}
const PUBLIC = new Set(['/', '/login', '/staff/login', '/register', '/forgot-password', '/invitation', '/staff/password']);
const AREA: Record<Role, string> = { client: '/cabinet', veterinarian: '/staff/vet', administrator: '/staff/admin' };
const inArea = (path: string, area: string) => path === area || path.startsWith(`${area}/`);

/** Лише зручність інтерфейсу; фактичний захист — на сервері (REQ-NF-015). */
export function canOpenPath(role: Role | undefined, path: string): boolean {
  if (PUBLIC.has(path)) return true;
  return role !== undefined && inArea(path, AREA[role]);
}
