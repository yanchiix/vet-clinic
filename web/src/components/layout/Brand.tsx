import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';

/** Вбудований знак: лапа на фіолетовому тлі; замінюється логотипом із конфігурації. */
function Mark() {
  return (
    <svg className="brand__mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <rect width="36" height="36" rx="10" fill="#6545D1" />
      <g fill="#F8F8FC">
        <ellipse cx="10.5" cy="14.5" rx="2.6" ry="3.3" />
        <ellipse cx="16.2" cy="10.2" rx="2.6" ry="3.4" />
        <ellipse cx="22.6" cy="10.2" rx="2.6" ry="3.4" />
        <ellipse cx="28" cy="14.5" rx="2.6" ry="3.3" />
        <path d="M18.8 17.5c3.6 0 7.3 3.6 7.3 7 0 2.6-2.2 3.8-4.5 3.4-1.1-.2-1.9-.5-2.8-.5s-1.7.3-2.8.5c-2.3.4-4.5-.8-4.5-3.4 0-3.4 3.7-7 7.3-7Z" />
      </g>
    </svg>
  );
}

export function BrandLink({ to = '/' }: { to?: string }) {
  const { brand } = useApp();
  return (
    <Link to={to} className="brand">
      {brand.logo ? <img className="brand__logo" src={brand.logo.src} alt={brand.name} /> : (
        <>
          <Mark />
          <span>{brand.name}</span>
        </>
      )}
    </Link>
  );
}
