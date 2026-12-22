import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import type { ClientProfile, PasswordLink } from '../../api/types.ts';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { SecretLinkDialog } from '../../components/shared/SecretLinkDialog.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { normalizePhone } from '../../lib/phone.ts';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

type Found = { id: string; firstName: string; lastName: string; phone: string };
const PHONE_ERROR = 'Вкажіть номер у форматі +380XXXXXXXXX.';

/** Адміністратор: пошук клієнтів (REQ-F-034) і запрошення (REQ-F-004). */
export function AdminHome() {
  useTitle('Кабінет адміністратора');
  const { api } = useApp();
  const [phone, setPhone] = useState('');
  const [namePart, setNamePart] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  const [result, setResult] = useState<Found[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<PasswordLink>();

  async function search(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(undefined);
    const normalized = phone.trim() === '' ? undefined : normalizePhone(phone);
    if (phone.trim() !== '' && !normalized) return setPhoneError(PHONE_ERROR);
    setPhoneError(undefined);
    if (!normalized && namePart.trim() === '') return setError('Вкажіть телефон або частину прізвища чи імені.');
    setBusy(true);
    try {
      const response = await api.call<{ items: Found[] }>('searchClients', { query: { phone: normalized, namePart: namePart.trim() || undefined } });
      setResult(response.items);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function createInvitation(clientId: string) {
    setError(undefined);
    try {
      setInvite(await api.call<PasswordLink>('createClientInvitation', { path: { clientId } }));
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <main id="main" className="container page stack">
      <PageHead
        title="Кабінет адміністратора"
        lead="Клієнти, облікові записи, розклад і записи на прийом."
        actions={
          <>
            <ButtonLink to="/staff/admin/clients/merge" variant="secondary">
              Об’єднати профілі
            </ButtonLink>
            <ButtonLink to="/staff/admin/clients/new" variant="secondary">
              Новий клієнт
            </ButtonLink>
          </>
        }
      />
      <section aria-labelledby="search-title" className="stack-sm">
        <h2 id="search-title">Пошук клієнтів</h2>
        <form className="panel form form-grid form-grid--2" onSubmit={search} noValidate>
          <Field label="Телефон" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={phoneError} hint="У форматі +380XXXXXXXXX" />
          <Field label="Прізвище або ім’я" value={namePart} onChange={(e) => setNamePart(e.target.value)} />
          <div className="form-actions" style={{ gridColumn: '1 / -1' }}>
            <Button type="submit" loading={busy}>
              Знайти
            </Button>
          </div>
        </form>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {result ? (
          <DataState empty={result.length === 0} emptyTitle="Клієнтів не знайдено">
            <ul className="list">
              {result.map((c) => (
                <li key={c.id}>
                  <div className="list__main">
                    <strong>
                      {c.lastName} {c.firstName}
                    </strong>
                    <span className="list__meta">{c.phone}</span>
                  </div>
                  <div className="row">
                    <Link to={`/staff/admin/appointments/new?clientId=${encodeURIComponent(c.id)}`}>Записати на прийом</Link>
                    <Button small variant="secondary" onClick={() => createInvitation(c.id)}>
                      Запрошення
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </DataState>
        ) : null}
      </section>
      <SecretLinkDialog title="Запрошення для клієнта" path="/invitation" token={invite?.token} expiresAt={invite?.expiresAt} onClose={() => setInvite(undefined)} />
    </main>
  );
}

export function AdminClientForm() {
  useTitle('Новий клієнт');
  const { api } = useApp();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [created, setCreated] = useState<ClientProfile>();
  const [invite, setInvite] = useState<PasswordLink>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const phone = normalizePhone(phoneInput);
    const next: Record<string, string> = {};
    if (firstName.trim() === '') next['firstName'] = 'Вкажіть ім’я.';
    if (lastName.trim() === '') next['lastName'] = 'Вкажіть прізвище.';
    if (!phone) next['phone'] = PHONE_ERROR;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    setFormError(undefined);
    try {
      setCreated(await api.call<ClientProfile>('createClientProfile', { body: { firstName: firstName.trim(), lastName: lastName.trim(), phone, ...(email.trim() ? { email: email.trim() } : {}) } }));
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function invitation() {
    if (!created) return;
    setFormError(undefined);
    try {
      setInvite(await api.call<PasswordLink>('createClientInvitation', { path: { clientId: created.id } }));
    } catch (e) {
      setFormError(errorText(e));
    }
  }

  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Новий клієнт" lead="Профіль без тварин; доступ до кабінету клієнт отримає за запрошенням." />
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      {created ? (
        <div className="stack-sm">
          <Alert tone="success">
            Профіль створено: {created.lastName} {created.firstName}, {created.phone}.
          </Alert>
          <div className="row">
            <Button onClick={invitation}>Створити запрошення</Button>
            <ButtonLink to="/staff/admin" variant="secondary">
              До пошуку клієнтів
            </ButtonLink>
          </div>
        </div>
      ) : (
        <form className="panel form" onSubmit={submit} noValidate>
          <div className="form-grid form-grid--2">
            <Field label="Ім’я" value={firstName} onChange={(e) => setFirstName(e.target.value)} error={errors['firstName']} />
            <Field label="Прізвище" value={lastName} onChange={(e) => setLastName(e.target.value)} error={errors['lastName']} />
          </div>
          <Field label="Телефон" type="tel" inputMode="tel" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} error={errors['phone']} hint="У форматі +380XXXXXXXXX" />
          <Field label="Електронна пошта (необов’язково)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="form-actions">
            <Button type="submit" loading={busy}>
              Створити профіль
            </Button>
          </div>
        </form>
      )}
      <SecretLinkDialog title="Запрошення для клієнта" path="/invitation" token={invite?.token} expiresAt={invite?.expiresAt} onClose={() => setInvite(undefined)} />
    </main>
  );
}
