import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { BrandLink } from './Brand.tsx';

export function SiteFooter({ showLinks = true }: { showLinks?: boolean } = {}) {
  const { brand } = useApp();
  const { phone, email, address, hours } = brand.contacts;
  return (
    <footer className="site-footer">
      <div className="container site-footer__row">
        <p className="site-footer__about">
          <strong>{brand.name}</strong> – особистий кабінет клієнта, ветеринара й адміністратора клініки.
        </p>
        {phone || email || address || hours ? (
          <div className="site-footer__contacts">
            {phone ? <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a> : null}
            {email ? <a href={`mailto:${email}`}>{email}</a> : null}
            {address ? <span>{address}</span> : null}
            {hours ? <span>{hours}</span> : null}
          </div>
        ) : null}
        {showLinks ? (
          <nav aria-label="Допоміжна навігація" className="site-footer__links">
            <Link to="/login">Кабінет клієнта</Link>
            <Link to="/staff/login">Кабінет працівника</Link>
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
