import { AuthAside } from '../../components/layout/AuthAside.tsx';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/errors.ts';
import { messageFor } from '../../api/messages.ts';
import { useApp } from '../../app/context.tsx';
import { homePathFor } from '../../auth/permissions.ts';
import type { Role } from '../../auth/session.ts';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { normalizePhone } from '../../lib/phone.ts';
import { useTitle } from '../../lib/useTitle.ts';

type Kind = 'client' | 'staff';

/** Вхід клієнта (за телефоном) або працівника (за логіном). Пароль надсилається без змін. */
export function Login({ kind }: { kind: Kind }) {
  const { api, sessionStore, sessionExpired, clearExpired } = useApp();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [identityError, setIdentityError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const staff = kind === 'staff';
  useTitle(staff ? 'Вхід для працівників' : 'Вхід');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    setFormError(undefined);
    let phone: string | undefined;
    let valid = true;
    if (staff) {
      if (identity.trim() === '') {
        setIdentityError('Вкажіть логін.');
        valid = false;
      } else setIdentityError(undefined);
    } else {
      phone = normalizePhone(identity);
      if (!phone) {
        setIdentityError('Вкажіть номер у форматі +380XXXXXXXXX.');
        valid = false;
      } else setIdentityError(undefined);
    }
    if (password === '') {
      setPasswordError('Введіть пароль.');
      valid = false;
    } else setPasswordError(undefined);
    if (!valid) return;

    submitting.current = true;
    setBusy(true);
    try {
      const body = staff ? { login: identity.trim(), password } : { phone, password };
      const created = await api.call<{ accessToken: string }>(staff ? 'createStaffSession' : 'createClientSession', { body, public: true });
      const current = await api.call<{ userId: string; role: Role }>('getCurrentSession', { token: created.accessToken });
      sessionStore.set({ token: created.accessToken, role: current.role, userId: current.userId });
      clearExpired();
      navigate(homePathFor(current.role), { replace: true });
    } catch (error) {
      setFormError(error instanceof ApiError && error.status === 401 ? `Невірний ${staff ? 'логін' : 'телефон'} або пароль.` : error instanceof ApiError ? messageFor(error) : messageFor({ status: 0, code: 'unexpected_error' }));
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <main id="main" className="auth">
      <AuthAside />
      <div className="auth__form stack">
      <div>
        <h1>{staff ? 'Вхід для працівників' : 'Вхід'}</h1>
        <p className="lead">{staff ? 'Кабінет ветеринара й адміністратора.' : 'Особистий кабінет клієнта.'}</p>
      </div>
      {sessionExpired ? <Alert tone="danger">Сеанс завершено. Увійдіть знову.</Alert> : null}
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      <form className="form" onSubmit={submit} noValidate>
        {staff ? (
          <Field label="Логін" name="login" autoComplete="username" value={identity} onChange={(e) => setIdentity(e.target.value)} error={identityError} />
        ) : (
          <Field label="Телефон" name="phone" type="tel" autoComplete="tel" inputMode="tel" value={identity} onChange={(e) => setIdentity(e.target.value)} error={identityError} hint="У форматі +380XXXXXXXXX" />
        )}
        <Field label="Пароль" name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={passwordError} />
        <div className="form-actions">
          <Button type="submit" loading={busy}>
            Увійти
          </Button>
        </div>
      </form>
      {staff ? null : (
        <p className="row">
          <Link to="/register">Створити кабінет</Link>
          <Link to="/forgot-password">Забули пароль?</Link>
        </p>
      )}
    </div>
    </main>
  );
}
