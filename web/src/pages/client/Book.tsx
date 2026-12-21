import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp, useSession } from '../../app/context.tsx';
import type { Appointment, ClientProfile, Items, Slot } from '../../api/types.ts';
import { ApiError } from '../../api/errors.ts';
import { messageFor } from '../../api/messages.ts';
import { whenOf } from '../../components/shared/Appointments.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { newKey } from '../../lib/id.ts';
import { formatKyivTime, todayInKyiv } from '../../lib/time.ts';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/** Запис клієнта на прийом (REQ-F-039, REQ-F-042): час за Києвом, ключ повтору, один запит на натискання. */
export function BookAppointment() {
  useTitle('Запис на прийом');
  const { api } = useApp();
  const session = useSession()!;
  const profile = useResource(() => api.call<ClientProfile>('getClientProfile', { path: { clientId: session.userId } }), [session.userId]);
  const [petId, setPetId] = useState('');
  const [date, setDate] = useState('');
  const [selected, setSelected] = useState<Slot>();
  const [petError, setPetError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [created, setCreated] = useState<Appointment>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const keyRef = useRef<{ id: string; key: string } | undefined>(undefined);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const slots = useResource(() => api.call<{ items: Slot[] }>('listAppointmentSlots', { query: { date } }), [date], validDate);
  const livePets = (profile.data?.pets ?? []).filter((p) => !p.deceased && !p.ownershipClosed);
  const times = useMemo(() => {
    const seen = new Map<string, Slot>();
    for (const slot of slots.data?.items ?? []) if (!seen.has(slot.startsAt)) seen.set(slot.startsAt, slot);
    return [...seen.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }, [slots.data]);

  async function confirm() {
    if (busyRef.current || !selected) return;
    if (petId === '') return setPetError('Оберіть тварину.');
    setPetError(undefined);
    setFormError(undefined);
    const id = `${petId}|${selected.veterinarianId}|${selected.startsAt}`;
    if (keyRef.current?.id !== id) keyRef.current = { id, key: newKey() };
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await api.call<Appointment>('createAppointment', {
        body: { clientId: session.userId, petId, veterinarianId: selected.veterinarianId, startsAt: selected.startsAt, idempotencyKey: keyRef.current.key },
      });
      setCreated(result);
    } catch (error) {
      setFormError(error instanceof ApiError ? messageFor(error) : errorText(error));
      if (error instanceof ApiError && error.status === 409) {
        setSelected(undefined);
        keyRef.current = undefined;
        slots.reload();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (created)
    return (
      <main id="main" className="container page page-narrow stack">
        <PageHead title="Запис на прийом" />
        <Alert tone="success">Запис підтверджено: {whenOf(created)}.</Alert>
        <p>
          <Link to="/cabinet">До кабінету</Link>
        </p>
      </main>
    );

  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Запис на прийом" lead="Час показано за київським часом. Тривалість прийому – 20 хвилин." />
      <DataState loading={profile.loading} error={profile.error} onRetry={profile.reload} empty={livePets.length === 0 && !profile.loading} emptyTitle="Немає тварин для запису. Спочатку додайте тварину в кабінеті.">
        <div className="panel form">
          <Field label="Тварина" control="select" value={petId} onChange={(e) => setPetId(e.target.value)} error={petError}>
            <option value="">Оберіть…</option>
            {livePets.map((p) => (
              <option key={p.id} value={p.id}>{`${p.name} (${p.species})`}</option>
            ))}
          </Field>
          <Field
            label="Дата"
            type="date"
            min={todayInKyiv()}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setSelected(undefined);
            }}
          />
          {validDate ? (
            <section aria-labelledby="slots-title" className="stack-sm">
              <h2 id="slots-title">Вільний час</h2>
              <DataState loading={slots.loading} error={slots.error} onRetry={slots.reload} empty={times.length === 0} emptyTitle="На цю дату немає вільного часу. Оберіть іншу дату.">
                <div className="slots">
                  {times.map((slot) => (
                    <button key={slot.startsAt} type="button" className="slot" aria-pressed={selected?.startsAt === slot.startsAt} onClick={() => setSelected(slot)}>
                      {formatKyivTime(slot.startsAt)}
                    </button>
                  ))}
                </div>
              </DataState>
            </section>
          ) : null}
          {formError ? <Alert tone="danger">{formError}</Alert> : null}
          <div className="form-actions">
            <Button loading={busy} disabled={!selected} onClick={confirm}>
              Підтвердити запис
            </Button>
          </div>
        </div>
      </DataState>
    </main>
  );
}
