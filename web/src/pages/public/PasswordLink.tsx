import { AuthAside } from '../../components/layout/AuthAside.tsx';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { PASSWORD_MAX, PASSWORD_MIN, validatePassword } from '../../lib/password.ts';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/**
 * Установлення пароля за одноразовим посиланням (REQ-F-004, REQ-F-014).
 * Токен читається з фрагмента `#token=…` (у запити до сервера й журнали він не потрапляє)
 * і прибирається з адреси; на сторінці не відображається.
 */
export function PasswordLink({ kind }: { kind: 'client' | 'staff' }) {
  const { api } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(location.hash.replace(/^#/, '')).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  useTitle('Встановлення пароля');

  useEffect(() => {
    if (location.hash) navigate(location.pathname, { replace: true });
  }, [location.hash, location.pathname, navigate]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    if (!validatePassword(password).ok) return setError(`Пароль має містити від ${PASSWORD_MIN} до ${PASSWORD_MAX} символів.`);
    setError(undefined);
    setFormError(undefined);
    busyRef.current = true;
    setBusy(true);
    try {
      await api.call(kind === 'client' ? 'setClientPasswordFromInvitation' : 'setStaffPasswordFromLink', { body: { token, password }, public: true });
      setDone(true);
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <main id="main" className="auth">
      <AuthAside />
      <div className="auth__form stack">
      <div>
        <h1>Встановлення пароля</h1>
        <p className="lead">Придумайте пароль для входу в кабінет.</p>
      </div>
      {!token ? (
        <Alert tone="danger">Посилання недійсне: відкрийте його повністю, як надіслала клініка.</Alert>
      ) : done ? (
        <div className="stack-sm">
          <Alert tone="success">Пароль встановлено. Тепер можна увійти.</Alert>
          <div>
            <ButtonLink to={kind === 'client' ? '/login' : '/staff/login'}>Увійти</ButtonLink>
          </div>
        </div>
      ) : (
        <>
          {formError ? <Alert tone="danger">{formError}</Alert> : null}
          <form className="form" onSubmit={submit} noValidate>
            <Field label="Пароль" name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} hint={`Від ${PASSWORD_MIN} до ${PASSWORD_MAX} символів; пробіли дозволені.`} />
            <div className="form-actions">
              <Button type="submit" loading={busy}>
                Встановити пароль
              </Button>
            </div>
          </form>
        </>
      )}
    </div>
    </main>
  );
}
