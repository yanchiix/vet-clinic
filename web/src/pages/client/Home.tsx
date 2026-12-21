import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp, useSession } from '../../app/context.tsx';
import type { Appointment, ClientProfile, Items } from '../../api/types.ts';
import { APPOINTMENT_STATUS } from '../../api/types.ts';
import { StatusBadge, whenOf } from '../../components/shared/Appointments.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

export function ClientHome() {
  useTitle('Мій кабінет');
  const { api } = useApp();
  const session = useSession()!;
  const profile = useResource(() => api.call<ClientProfile>('getClientProfile', { path: { clientId: session.userId } }), [session.userId]);
  const appointments = useResource(() => api.call<Items<Appointment>>('listAppointments', { query: { clientId: session.userId } }), [session.userId]);
  const [cancelling, setCancelling] = useState<Appointment>();
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string>();
  const pets = profile.data?.pets ?? [];
  const petName = (id: string) => pets.find((p) => p.id === id)?.name ?? 'Тварина';

  async function cancel() {
    if (!cancelling || busy) return;
    setBusy(true);
    setDialogError(undefined);
    try {
      await api.call('cancelAppointment', { path: { appointmentId: cancelling.id } });
      setCancelling(undefined);
      appointments.reload();
    } catch (error) {
      setDialogError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="container page stack">
      <PageHead title="Мій кабінет" lead={profile.data ? `${profile.data.firstName} ${profile.data.lastName}` : undefined} />

      <section aria-labelledby="pets-title">
        <div className="page-head" style={{ marginBottom: 'var(--s2)' }}>
          <h2 id="pets-title">Мої тварини</h2>
          {pets.length > 0 ? (
            <ButtonLink to="/cabinet/pets/new" variant="secondary" small>
              Додати тварину
            </ButtonLink>
          ) : null}
        </div>
        <DataState
          loading={profile.loading}
          error={profile.error}
          onRetry={profile.reload}
          empty={pets.length === 0}
          emptyTitle="У вас ще немає тварин"
          emptyAction={<ButtonLink to="/cabinet/pets/new">Додати тварину</ButtonLink>}
        >
          <ul className="list">
            {pets.map((pet) => (
              <li key={pet.id}>
                <div className="list__main">
                  <Link to={`/cabinet/pets/${pet.id}`}>{pet.name}</Link>
                  <span className="list__meta">{pet.species}</span>
                </div>
                <div className="row">
                  {pet.deceased ? <span className="badge badge--muted">Тварина загинула</span> : null}
                  {pet.ownershipClosed ? <span className="badge badge--muted">Опіку припинено</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </DataState>
      </section>

      <section aria-labelledby="appointments-title">
        <div className="page-head" style={{ marginBottom: 'var(--s2)' }}>
          <h2 id="appointments-title">Мої прийоми</h2>
          <ButtonLink to="/cabinet/appointments/new" variant="secondary" small>
            Новий запис
          </ButtonLink>
        </div>
        <DataState loading={appointments.loading} error={appointments.error} onRetry={appointments.reload} empty={(appointments.data?.items.length ?? 0) === 0} emptyTitle="Прийомів ще немає">
          <ul className="list">
            {appointments.data?.items.map((a) => (
              <li key={a.id}>
                <div className="list__main">
                  <strong>{whenOf(a)}</strong>
                  <span className="list__meta">{petName(a.petId)}</span>
                </div>
                <div className="row">
                  <StatusBadge status={a.status} />
                  {a.status === APPOINTMENT_STATUS.confirmed ? (
                    <Button
                      variant="danger"
                      small
                      onClick={() => {
                        setDialogError(undefined);
                        setCancelling(a);
                      }}
                    >
                      Скасувати запис
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </DataState>
      </section>

      <Dialog open={cancelling !== undefined} title="Скасувати запис" onClose={() => setCancelling(undefined)}>
        <p>Запис на {cancelling ? whenOf(cancelling) : ''} буде скасовано.</p>
        {dialogError ? <Alert tone="danger">{dialogError}</Alert> : null}
        <div className="form-actions">
          <Button variant="danger" loading={busy} onClick={cancel}>
            Так, скасувати
          </Button>
          <Button variant="secondary" onClick={() => setCancelling(undefined)}>
            Залишити запис
          </Button>
        </div>
      </Dialog>
    </main>
  );
}
