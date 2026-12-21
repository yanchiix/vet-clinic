import { CalendarDays, CalendarPlus, Clock, LayoutDashboard, LogOut, PawPrint, Search, Stethoscope, UserCog, Users, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useApp, useSession } from '../../app/context.tsx';
import { navigationFor } from '../../auth/permissions.ts';
import { BrandLink } from './Brand.tsx';

const ICONS: Record<string, LucideIcon> = {
  '/cabinet': LayoutDashboard,
  '/cabinet/appointments/new': CalendarPlus,
  '/staff/vet': Stethoscope,
  '/staff/vet/pets': Search,
  '/staff/admin': Users,
  '/staff/admin/pets': PawPrint,
  '/staff/admin/appointments': CalendarDays,
  '/staff/admin/schedule': Clock,
  '/staff/admin/staff': UserCog,
};
const ROLE_LABEL = { client: 'Клієнт', veterinarian: 'Ветеринар', administrator: 'Адміністратор' } as const;

/**
 * Каркас особистого кабінету. Працівники на комп'ютері — бічна навігація, клієнт — верхня смуга;
 * на вузьких екранах навігація стає нижньою панеллю вкладок, вихід — у верхній смузі.
 */
export function CabinetShell() {
  const session = useSession()!;
  const { api, sessionStore } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const staff = session.role !== 'client';

  async function logout() {
    if (busy) return;
    setBusy(true);
    const loginPath = session.role === 'client' ? '/login' : '/staff/login';
    try {
      await api.call('deleteCurrentSession');
    } catch {
      /* сеанс у браузері завершується в будь-якому разі */
    }
    sessionStore.clear();
    navigate(loginPath, { replace: true });
  }

  const items = navigationFor(session.role);
  return (
    <div className="cabinet" data-layout={staff ? 'side' : 'top'}>
      <a className="skip-link" href="#main">
        Перейти до змісту
      </a>
      <div className="cab-side">
        <header className="cab-brand">
          <BrandLink to={items[0]!.path} />
        </header>
        <nav className="cab-nav" aria-label="Навігація кабінету">
          {items.map((item, index) => {
            const Icon = ICONS[item.path] ?? LayoutDashboard;
            return (
              <NavLink key={item.path} to={item.path} end={index === 0}>
                <Icon size={20} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
        <div className="cab-foot" role="region" aria-label="Сеанс користувача">
          <span className="cab-role">{ROLE_LABEL[session.role]}</span>
          <button type="button" className="cab-logout" onClick={logout} aria-label="Вийти">
            <LogOut size={18} aria-hidden="true" />
            <span className="cab-logout__text" aria-hidden="true">
              Вийти
            </span>
          </button>
        </div>
      </div>
      <div className="cab-content">
        <Outlet />
      </div>
    </div>
  );
}
