import { AuthAside } from '../../components/layout/AuthAside.tsx';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { PASSWORD_MAX, PASSWORD_MIN, validatePassword } from '../../lib/password.ts';
import { normalizePhone } from '../../lib/phone.ts';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

const PASSWORD_HINT = `Від ${PASSWORD_MIN} до ${PASSWORD_MAX} символів; пробіли дозволені.`;
const PHONE_ERROR = 'Вкажіть номер у форматі +380XXXXXXXXX.';

/**
 * Спільний двокроковий потік «код → пароль» для самореєстрації (REQ-F-003) та відновлення пароля (REQ-F-007).
 */
function CodeFlow({ mode }: { mode: 'register' | 'reset' }) {
  const { api } = useApp();
  const register = mode === 'register';
  const [step, setStep] = useState<'details' | 'code' | 'done'>('details');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const phone = normalizePhone(phoneInput);

  async function guarded(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFormError(undefined);
    try {
      await action();
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestCode(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (register && firstName.trim() === '') next['firstName'] = 'Вкажіть ім’я.';
    if (register && lastName.trim() === '') next['lastName'] = 'Вкажіть прізвище.';
    if (!phone) next['phone'] = PHONE_ERROR;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    void guarded(async () => {
      const body = register ? { firstName: firstName.trim(), lastName: lastName.trim(), phone, ...(email.trim() ? { email: email.trim() } : {}) } : { phone };
      const result = await api.call<{ status: string }>(register ? 'requestClientRegistrationCode' : 'requestClientPasswordReset', { body, public: true });
      if (result?.status === 'unconfirmed') setFormError('SMS не підтверджено: надсилання не вдалося або не підтверджене. Спробуйте ще раз.');
      else setStep('code');
    });
  }

  function confirm(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (code.trim() === '') next['code'] = 'Введіть код із SMS.';
    const check = validatePassword(password);
    if (!check.ok) next['password'] = `Пароль має містити від ${PASSWORD_MIN} до ${PASSWORD_MAX} символів.`;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    void guarded(async () => {
      const body = register ? { phone, code: code.trim(), password } : { phone, code: code.trim(), newPassword: password };
      await api.call(register ? 'confirmClientRegistration' : 'confirmClientPasswordReset', { body, public: true });
      setStep('done');
    });
  }

  if (step === 'done')
    return (
      <div className="stack-sm">
        <Alert tone="success">{register ? 'Кабінет створено: ви зареєстровано.' : 'Пароль змінено.'}</Alert>
        <div>
          <ButtonLink to="/login">Увійти</ButtonLink>
        </div>
      </div>
    );

  return (
    <>
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      {step === 'details' ? (
        <form className="form" onSubmit={requestCode} noValidate>
          {register ? (
            <div className="form-grid form-grid--2">
              <Field label="Ім’я" name="firstName" autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} error={errors['firstName']} />
              <Field label="Прізвище" name="lastName" autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} error={errors['lastName']} />
            </div>
          ) : null}
          <Field label="Телефон" name="phone" type="tel" autoComplete="tel" inputMode="tel" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} error={errors['phone']} hint="Код підтвердження надійде в SMS." />
          {register ? <Field label="Електронна пошта (необов’язково)" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /> : null}
          <div className="form-actions">
            <Button type="submit" loading={busy}>
              Отримати код
            </Button>
          </div>
        </form>
      ) : (
        <form className="form" onSubmit={confirm} noValidate>
          <p className="lead">Код надіслано на {phone}.</p>
          <Field label="Код з SMS" name="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} error={errors['code']} />
          <Field label="Пароль" name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors['password']} hint={PASSWORD_HINT} />
          <div className="form-actions">
            <Button type="submit" loading={busy}>
              Підтвердити
            </Button>
          </div>
        </form>
      )}
    </>
  );
}

export function Register() {
  useTitle('Створення кабінету');
  return (
    <main id="main" className="auth">
      <AuthAside />
      <div className="auth__form stack">
      <div>
        <h1>Створення кабінету</h1>
        <p className="lead">Для запису на прийом і перегляду медичної історії тварин.</p>
      </div>
      <CodeFlow mode="register" />
      <p>
        Уже є кабінет? <Link to="/login">Перейти до входу</Link>
      </p>
    </div>
    </main>
  );
}

export function ForgotPassword() {
  useTitle('Відновлення пароля');
  return (
    <main id="main" className="auth">
      <AuthAside />
      <div className="auth__form stack">
      <div>
        <h1>Відновлення пароля</h1>
        <p className="lead">Код підтвердження надійде на номер телефону вашого кабінету.</p>
      </div>
      <CodeFlow mode="reset" />
      <p>
        <Link to="/login">Повернутися до входу</Link>
      </p>
    </div>
    </main>
  );
}
