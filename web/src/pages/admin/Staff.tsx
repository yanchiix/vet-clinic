import { useRef, useState, type FormEvent } from 'react';
import { useApp } from '../../app/context.tsx';
import type { Items, PasswordLink, StaffAccount } from '../../api/types.ts';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { SecretLinkDialog } from '../../components/shared/SecretLinkDialog.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

const ROLE_LABEL = { administrator: 'Адміністратор', veterinarian: 'Ветеринар' } as const;
const LOGIN_RULE = /^[A-Za-z0-9._-]{3,50}$/;

/** Облікові записи працівників: створення, блокування, посилання для пароля (REQ-F-012, 014…017). */
export function AdminStaff() {
  useTitle('Працівники');
  const { api } = useApp();
  const staff = useResource(() => api.call<Items<StaffAccount>>('listStaffAccounts'), []);
  const [login, setLogin] = useState('');
  const [role, setRole] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<StaffAccount>();
  const [link, setLink] = useState<PasswordLink>();
  const [blocking, setBlocking] = useState<StaffAccount>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function guarded(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!LOGIN_RULE.test(login)) next['login'] = 'Логін: від 3 до 50 символів – латиниця, цифри, крапка, підкреслення, дефіс.';
    if (role === '') next['role'] = 'Оберіть роль.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    void guarded(async () => {
      const account = await api.call<StaffAccount>('createStaffAccount', { body: { login, role } });
      setCreated(account);
      setLogin('');
      staff.reload();
    });
  }

  function setBlocked(account: StaffAccount, blocked: boolean) {
    void guarded(async () => {
      await api.call('changeStaffAccountAvailability', { path: { staffId: account.id }, body: { blocked } });
      setBlocking(undefined);
      staff.reload();
    }).then(() => setBlocking(undefined));
  }

  function passwordLink(account: StaffAccount) {
    void guarded(async () => {
      setLink(await api.call<PasswordLink>('createStaffPasswordLink', { path: { staffId: account.id } }));
    });
  }

  const linkButton = (account: StaffAccount) => (
    <Button small variant="secondary" onClick={() => passwordLink(account)}>
      Посилання для пароля<span className="visually-hidden"> ({account.login})</span>
    </Button>
  );

  return (
    <main id="main" className="container page stack">
      <PageHead title="Працівники" lead="Облікові записи ветеринарів і адміністраторів." />
      <section aria-labelledby="new-title" className="stack-sm">
        <h2 id="new-title">Новий обліковий запис</h2>
        <form className="panel form form-grid form-grid--2" onSubmit={create} noValidate>
          <Field label="Логін" autoComplete="off" value={login} onChange={(e) => setLogin(e.target.value)} error={errors['login']} />
          <Field label="Роль" control="select" value={role} onChange={(e) => setRole(e.target.value)} error={errors['role']}>
            <option value="">Оберіть…</option>
            <option value="veterinarian">Ветеринар</option>
            <option value="administrator">Адміністратор</option>
          </Field>
          <div className="form-actions" style={{ gridColumn: '1 / -1' }}>
            <Button type="submit" loading={busy}>
              Створити обліковий запис
            </Button>
          </div>
        </form>
        {created ? (
          <Alert tone="success">
            Обліковий запис {created.login} створено. {linkButton(created)}
          </Alert>
        ) : null}
      </section>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      <section aria-labelledby="list-title">
        <h2 id="list-title" style={{ marginBottom: 'var(--s3)' }}>
          Усі працівники
        </h2>
        <DataState loading={staff.loading} error={staff.error} onRetry={staff.reload} empty={(staff.data?.items.length ?? 0) === 0} emptyTitle="Працівників ще немає">
          <div className="table-wrap">
            <table className="table table--stack">
              <thead>
                <tr>
                  <th scope="col">Логін</th>
                  <th scope="col">Роль</th>
                  <th scope="col">Стан</th>
                  <th scope="col">Дії</th>
                </tr>
              </thead>
              <tbody>
                {staff.data?.items.map((account) => (
                  <tr key={account.id}>
                    <td data-label="Логін">{account.login}</td>
                    <td data-label="Роль">{ROLE_LABEL[account.role]}</td>
                    <td data-label="Стан">{account.blocked ? <span className="badge badge--bad">Заблоковано</span> : <span className="badge badge--ok">Активний</span>}</td>
                    <td data-label="Дії">
                      <div className="row">
                        {account.blocked ? (
                          <Button small variant="secondary" onClick={() => setBlocked(account, false)}>
                            Розблокувати<span className="visually-hidden"> ({account.login})</span>
                          </Button>
                        ) : (
                          <Button small variant="danger" onClick={() => setBlocking(account)}>
                            Заблокувати<span className="visually-hidden"> ({account.login})</span>
                          </Button>
                        )}
                        {linkButton(account)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataState>
      </section>

      <Dialog open={blocking !== undefined} title="Заблокувати працівника?" onClose={() => setBlocking(undefined)}>
        <p>Обліковий запис {blocking?.login} втратить доступ, активні сеанси буде завершено. Розблокувати його можна пізніше.</p>
        <div className="form-actions">
          <Button variant="danger" loading={busy} onClick={() => blocking && setBlocked(blocking, true)}>
            Так, заблокувати
          </Button>
          <Button variant="secondary" onClick={() => setBlocking(undefined)}>
            Скасувати
          </Button>
        </div>
      </Dialog>
      <SecretLinkDialog title="Встановлення пароля працівника" path="/staff/password" token={link?.token} expiresAt={link?.expiresAt} onClose={() => setLink(undefined)} />
    </main>
  );
}
