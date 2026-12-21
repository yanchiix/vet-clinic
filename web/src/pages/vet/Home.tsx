import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { ApiError } from '../../api/errors.ts';
import type { Appointment, Items } from '../../api/types.ts';
import { APPOINTMENT_STATUS } from '../../api/types.ts';
import { StatusBadge } from '../../components/shared/Appointments.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { formatKyivTime, kyivDayBounds, todayInKyiv } from '../../lib/time.ts';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/** Кабінет ветеринара: прийоми обраної доби за київським часом і зміна статусів (REQ-F-046…048). */
export function VetHome() {
  useTitle('Кабінет ветеринара');
  const { api } = useApp();
  const [date, setDate] = useState(todayInKyiv);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const appointments = useResource(
    () => {
      const { from, to } = kyivDayBounds(date);
      return api.call<Items<Appointment>>('listAppointments', { query: { from, to } });
    },
    [date],
    validDate,
  );
  const [petNames, setPetNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  const [cancelling, setCancelling] = useState<Appointment>();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();

  useEffect(() => {
    const ids = [...new Set((appointments.data?.items ?? []).map((a) => a.petId))].filter((id) => !(id in petNames));
    if (ids.length === 0) return;
    let cancelled = false;
    void Promise.all(ids.map((id) => api.call<{ name: string }>('getPet', { path: { petId: id } }).then((p) => [id, p.name] as const, () => [id, 'Тварина'] as const))).then((pairs) => {
      if (!cancelled) setPetNames((current) => ({ ...current, ...Object.fromEntries(pairs) }));
    });
    return () => {
      cancelled = true;
    };
  }, [appointments.data, api, petNames]);

  async function change(appointment: Appointment, body: Record<string, string>) {
    if (busyId) return false;
    setBusyId(appointment.id);
    setError(undefined);
    try {
      await api.call('changeAppointmentStatus', { path: { appointmentId: appointment.id }, body });
      appointments.reload();
      return true;
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 && body['status'] === APPOINTMENT_STATUS.done ? 'Не вдалося позначити прийом проведеним: спершу збережіть запис огляду («Запис огляду») і переконайтеся, що прийом уже розпочався.' : errorText(e));
      return false;
    } finally {
      setBusyId(undefined);
    }
  }

  async function confirmCancel() {
    if (!cancelling) return;
    if (reason.trim() === '') return setReasonError('Вкажіть причину скасування — це обов’язкове поле.');
    setReasonError(undefined);
    const ok = await change(cancelling, { status: APPOINTMENT_STATUS.cancelled, reason: reason.trim() });
    if (ok) {
      setCancelling(undefined);
      setReason('');
    }
  }

  const items = appointments.data?.items ?? [];
  return (
    <main id="main" className="container page stack">
      <PageHead title="Кабінет ветеринара" lead="Прийоми обраної доби за київським часом." />
      <section aria-labelledby="day-title" className="stack-sm">
        <div className="page-head" style={{ marginBottom: 0, flexWrap: "wrap", alignItems: "flex-end" }}>
          <h2 id="day-title">Прийоми</h2>
          <div style={{ minWidth: 200 }}>
            <Field label="Дата" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <DataState loading={appointments.loading} error={appointments.error} onRetry={appointments.reload} empty={items.length === 0} emptyTitle="Прийомів на цей день немає">
          <ul className="list">
            {items.map((a) => (
              <li key={a.id}>
                <div className="list__main">
                  <div className="row">
                    <strong>{formatKyivTime(a.startsAt)}</strong>
                    <span className="list__meta">– {formatKyivTime(a.endsAt)}</span>
                  </div>
                  <Link to={`/staff/vet/pets/${a.petId}`}>{petNames[a.petId] ?? 'Тварина'}</Link>
                </div>
                <div className="row">
                  <StatusBadge status={a.status} />
                  {a.status === APPOINTMENT_STATUS.confirmed ? (
                    <>
                      <Button small loading={busyId === a.id} onClick={() => change(a, { status: APPOINTMENT_STATUS.done })}>
                        Проведений
                      </Button>
                      <Button small variant="secondary" onClick={() => change(a, { status: APPOINTMENT_STATUS.noShow })}>
                        Неявка
                      </Button>
                      <Button
                        small
                        variant="danger"
                        onClick={() => {
                          setReason('');
                          setReasonError(undefined);
                          setCancelling(a);
                        }}
                      >
                        Скасувати
                      </Button>
                    </>
                  ) : null}
                  {a.status === APPOINTMENT_STATUS.confirmed || a.status === APPOINTMENT_STATUS.done ? (
                    <ButtonLink small variant="ghost" to={`/staff/vet/appointments/${a.id}/record`}>
                      Запис огляду
                    </ButtonLink>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </DataState>
      </section>

      <Dialog open={cancelling !== undefined} title="Скасування прийому" onClose={() => setCancelling(undefined)}>
        <p>Скасування клінікою вимагає причини; вона зберігається в історії статусів.</p>
        <Field label="Причина" control="textarea" value={reason} onChange={(e) => setReason(e.target.value)} error={reasonError} />
        <div className="form-actions">
          <Button variant="danger" loading={busyId !== undefined} onClick={confirmCancel}>
            Підтвердити скасування
          </Button>
          <Button variant="secondary" onClick={() => setCancelling(undefined)}>
            Не скасовувати
          </Button>
        </div>
      </Dialog>
    </main>
  );
}
