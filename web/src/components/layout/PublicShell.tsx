import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { BrandLink } from './Brand.tsx';

export function SiteFooter({ showLinks = true }: { showLinks?: boolean } = {}) {
  const { brand } = useApp();
  const { phone, email, address, hours } = brand.contacts;
  const hasContacts = Boolean(phone || email || address || hours);
  return (
    <footer className="site-footer">
      <div className="container site-footer__grid">
        <div className="stack-sm">
          <p className="brand" style={{ color: 'inherit' }}>
            {brand.name}
          </p>
          <small>Особистий кабінет клієнта, ветеринара й адміністратора клініки.</small>
        </div>
        {hasContacts ? (
          <div className="stack-sm">
            <h2 style={{ color: 'inherit', fontSize: '1rem' }}>Контакти</h2>
            {phone ? (
              <p>
                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a>
              </p>
            ) : null}
            {email ? (
              <p>
                <a href={`mailto:${email}`}>{email}</a>
              </p>
            ) : null}
            {address ? <p>{address}</p> : null}
            {hours ? <p>{hours}</p> : null}
          </div>
        ) : null}
        {showLinks ? (
        <nav aria-label="Допоміжна навігація" className="stack-sm">
          <p>
            <Link to="/login">Кабінет клієнта</Link>
          </p>
          <p>
            <Link to="/staff/login">Кабінет працівника</Link>
          </p>
        </nav>
        ) : null}
      </div>
    </footer>
  );
}

/** Каркас публічних сторінок: пропуск до змісту, шапка, зміст, підвал. */
export function PublicShell({ children }: { children?: ReactNode }) {
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Перейти до змісту
      </a>
      <header className="site-header">
        <div className="container site-header__bar">
          <BrandLink />
          <nav className="site-nav" aria-label="Основна навігація">
            <Link to="/login">Вхід для клієнтів</Link>
            <Link to="/staff/login">Вхід для працівників</Link>
          </nav>
        </div>
      </header>
      {children ?? <Outlet />}
      <SiteFooter />
    </div>
  );
}
