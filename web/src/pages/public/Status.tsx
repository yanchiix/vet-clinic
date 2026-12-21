import { ButtonLink } from '../../components/ui/Button.tsx';
import { useTitle } from '../../lib/useTitle.ts';

export function NotFound() {
  useTitle('Сторінку не знайдено');
  return (
    <main id="main" className="container page page-narrow stack">
      <h1>Сторінку не знайдено</h1>
      <p className="lead">Перевірте адресу або поверніться на головну.</p>
      <div>
        <ButtonLink to="/">На головну</ButtonLink>
      </div>
    </main>
  );
}

export function Forbidden() {
  useTitle('Доступ заборонено');
  return (
    <main id="main" className="container page page-narrow stack">
      <h1>Доступ заборонено</h1>
      <p className="lead">У вашому обліковому записі немає прав для цієї сторінки.</p>
      <div>
        <ButtonLink to="/" variant="secondary">
          На головну
        </ButtonLink>
      </div>
    </main>
  );
}
