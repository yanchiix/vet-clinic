import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import type { Appointment, ClientProfile, Items, StaffAccount } from '../../api/types.ts';
import { StatusBadge, whenOf } from '../../components/shared/Appointments.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { CheckField, Field } from '../../components/ui/Field.tsx';
import { newKey } from '../../lib/id.ts';
import { normalizePhone } from '../../lib/phone.ts';
import { formatKyivTime, kyivDayBounds, kyivLocalToInstant, todayInKyiv } from '../../lib/time.ts';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/** Прийоми обраної доби (без медичного змісту, REQ-F-064). */
export function AdminAppointments() {
  useTitle('Прийоми');
  const { api } = useApp();
  const [date, setDate] = useState(todayInKyiv);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const list = useResource(
    () => {
      const { from, to } = kyivDayBounds(date);
      return api.call<Items<Appointment>>('listAppointments', { query: { from, to } });
    },
    [date],
    valid,
  );
  const [petNames, setPetNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const ids = [...new Set((list.data?.items ?? []).map((a) => a.petId))].filter((id) => !(id in petNames));
    if (ids.length === 0) return;
    let cancelled = false;
    void Promise.all(ids.map((id) => api.call<{ name: string }>('getPet', { path: { petId: id } }).then((p) => [id, p.name] as const, () => [id, 'Тварина'] as const))).then((pairs) => {
      if (!cancelled) setPetNames((current) => ({ ...current, ...Object.fromEntries(pairs) }));
    });
    return () => {
      cancelled = true;
    };
  }, [list.data, api, petNames]);
  const items = list.data?.items ?? [];
  return (
    <main id="main" className="container page stack">
      <PageHead
        title="Прийоми"
        lead="Прийоми обраної доби за київським часом."
        actions={
          <ButtonLink to="/staff/admin/appointments/new" variant="secondary">
            Новий запис
          </ButtonLink>
        }
      />
      <div style={{ maxWidth: 240 }}>
        <Field label="Дата" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      <DataState loading={list.loading} error={list.error} onRetry={list.reload} empty={items.length === 0} emptyTitle="Прийомів на цей день немає">
        <ul className="list">
          {items.map((a) => (
            <li key={a.id}>
              <div className="list__main">
                <strong>{formatKyivTime(a.startsAt)}</strong>
                <Link to={`/staff/admin/pets/${a.petId}`}>{petNames[a.petId] ?? 'Тварина'}</Link>
              </div>
              <StatusBadge status={a.status} />
            </li>
          ))}
        </ul>
      </DataState>
    </main>
  );
}

type Found = { id: string; firstName: string; lastName: string; phone: string };

/** Запис, внесений адміністратором для клієнта (REQ-F-039, REQ-F-051): неіснуючий і неоднозначний час відхиляється. */
export function AdminAppointmentForm() {
  useTitle('Новий запис');
  const { api } = useApp();
  const [params] = useSearchParams();
  const staff = useResource(() => api.call<Items<StaffAccount>>('listStaffAccounts'), []);
  const [clientId, setClientId] = useState(params.get('clientId') ?? '');
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  const [found, setFound] = useState<Found[]>();
  const profile = useResource(() => api.call<ClientProfile>('getClientProfile', { path: { clientId } }), [clientId], clientId !== '');
  const [petId, setPetId] = useState('');
  const [vetId, setVetId] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [historical, setHistorical] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [created, setCreated] = useState<Appointment>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const keyRef = useRef<{ id: string; key: string } | undefined>(undefined);

  async function findClient() {
    const normalized = normalizePhone(phone);
    if (!normalized) return setPhoneError('Вкажіть номер у форматі +380XXXXXXXXX.');
    setPhoneError(undefined);
    setFormError(undefined);
    try {
      setFound((await api.call<{ items: Found[] }>('searchClients', { query: { phone: normalized } })).items);
    } catch (e) {
      setFormError(errorText(e));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    const next: Record<string, string> = {};
    if (clientId === '') next['client'] = 'Оберіть клієнта.';
    if (petId === '') next['pet'] = 'Оберіть тварину.';
    if (vetId === '') next['vet'] = 'Оберіть ветеринара.';
    if (date === '') next['date'] = 'Вкажіть дату.';
    let startsAt: string | undefined;
    if (date !== '' || time !== '') {
      const converted = kyivLocalToInstant(date, time);
      if (converted.ok) startsAt = converted.instant;
      else if (date !== '') {
        next['time'] =
          converted.reason === 'nonexistent'
            ? 'Цього часу не існує через перехід на літній час. Оберіть інший час.'
            : converted.reason === 'ambiguous'
              ? 'Цей час неоднозначний: він настає двічі через перехід на зимовий час. Оберіть інший час.'
              : 'Вкажіть час у форматі ГГ:ХХ.';
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || !startsAt) return;
    const id = [clientId, petId, vetId, startsAt, historical].join('|');
    if (keyRef.current?.id !== id) keyRef.current = { id, key: newKey() };
    busyRef.current = true;
    setBusy(true);
    setFormError(undefined);
    try {
      setCreated(await api.call<Appointment>('createAppointment', { body: { clientId, petId, veterinarianId: vetId, startsAt, ...(historical ? { historical: true } : {}), idempotencyKey: keyRef.current.key } }));
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const vets = (staff.data?.items ?? []).filter((s) => s.role === 'veterinarian' && !s.blocked);
  const pets = profile.data?.pets ?? [];

  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Новий запис" lead="Час вводиться за київським часом." />
      <DataState loading={staff.loading} error={staff.error} onRetry={staff.reload}>
        {created ? (
          <div className="stack-sm">
            <Alert tone="success">Запис створено: {whenOf(created)}.</Alert>
            <p>
              <Link to="/staff/admin/appointments">До прийомів</Link>
            </p>
          </div>
        ) : (
          <form className="panel form" onSubmit={submit} noValidate>
            {formError ? <Alert tone="danger">{formError}</Alert> : null}
            <div className="stack-sm">
              <Field label="Телефон клієнта" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={phoneError ?? errors['client']} />
              <div>
                <Button variant="secondary" onClick={findClient}>
                  Знайти клієнта
                </Button>
              </div>
              {found ? (
                found.length === 0 ? (
                  <p className="list__meta">Клієнтів не знайдено.</p>
                ) : (
                  <div className="row">
                    {found.map((c) => (
                      <Button
                        key={c.id}
                        variant={c.id === clientId ? 'primary' : 'secondary'}
                        small
                        onClick={() => {
                          setClientId(c.id);
                          setPetId('');
                        }}
                      >
                        {c.lastName} {c.firstName}
                      </Button>
                    ))}
                  </div>
                )
              ) : null}
            </div>
            {clientId !== '' ? (
              <DataState loading={profile.loading} error={profile.error} onRetry={profile.reload}>
                <Field label="Тварина" control="select" value={petId} onChange={(e) => setPetId(e.target.value)} error={errors['pet']}>
                  <option value="">Оберіть…</option>
                  {pets
                    .filter((p) => !p.deceased && !p.ownershipClosed)
                    .map((p) => (
                      <option key={p.id} value={p.id}>{`${p.name} (${p.species})`}</option>
                    ))}
                </Field>
              </DataState>
            ) : null}
            <Field label="Ветеринар" control="select" value={vetId} onChange={(e) => setVetId(e.target.value)} error={errors['vet']}>
              <option value="">Оберіть…</option>
              {vets.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.login}
                </option>
              ))}
            </Field>
            <div className="form-grid form-grid--2">
              <Field label="Дата" type="date" value={date} onChange={(e) => setDate(e.target.value)} error={errors['date']} />
              <Field label="Час" type="time" value={time} onChange={(e) => setTime(e.target.value)} error={errors['time']} />
            </div>
            <CheckField label="Історичний прийом (вже відбувся)" checked={historical} onChange={(e) => setHistorical(e.target.checked)} />
            <div className="form-actions">
              <Button type="submit" loading={busy}>
                Створити запис
              </Button>
            </div>
          </form>
        )}
      </DataState>
    </main>
  );
}
