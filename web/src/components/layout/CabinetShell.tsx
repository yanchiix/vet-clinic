import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useApp, useSession } from '../../app/context.tsx';
import { navigationFor } from '../../auth/permissions.ts';
import { SiteFooter } from './PublicShell.tsx';
import { BrandLink } from './Brand.tsx';

/** Каркас особистого кабінету: навігація за роллю й вихід. Лише для автентифікованої ролі. */
export function CabinetShell() {
  const session = useSession()!;
  const { api, sessionStore } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Перейти до змісту
      </a>
      <header className="site-header cabinet-bar">
        <div className="container site-header__bar">
          <BrandLink to={navigationFor(session.role)[0]!.path} />
          <nav className="site-nav" aria-label="Навігація кабінету">
            {navigationFor(session.role).map((item, index) => (
              <NavLink key={item.path} to={item.path} end={index === 0}>
                {item.label}
              </NavLink>
            ))}
            <button type="button" className="linklike" onClick={logout}>
              <LogOut size={16} aria-hidden="true" style={{ marginRight: 6 }} />
              Вийти
            </button>
          </nav>
        </div>
      </header>
      <Outlet />
      <SiteFooter showLinks={false} />
    </div>
  );
}
