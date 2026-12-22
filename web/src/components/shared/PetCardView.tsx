import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import type { Items, MedicalRecord, Pet, Recommendation, Referral } from '../../api/types.ts';
import { formatKyivDate, kyivDateOf } from '../../lib/time.ts';
import { errorText, useResource } from '../../lib/useResource.ts';
import { Alert } from '../ui/Alert.tsx';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { DataState } from '../ui/DataState.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';
import { PageHead } from './PageHead.tsx';

type Role = 'client' | 'veterinarian' | 'administrator';
type PetData = Partial<Pet> & { id: string; name: string; species: string };

const BACK: Record<Role, string> = { client: '/cabinet', veterinarian: '/staff/vet/pets', administrator: '/staff/admin/pets' };

/** Календарна дата `YYYY-MM-DD` у показі інтерфейсу; полудень UTC не зсуває добу за Києвом. */
const dateOnly = (date: string) => formatKyivDate(`${date}T12:00:00Z`);

function AttachmentButton({ recordId, versionId, attachmentId, label }: { recordId: string; versionId: string; attachmentId: string; label: string }) {
  const { api } = useApp();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Файл завантажується запитом із токеном (REQ-NF-015): прямого посилання без авторизації немає. */
  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      const blob = await api.call<Blob>('getMedicalAttachment', { path: { recordId, versionId, attachmentId }, blob: true });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${label}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="secondary" small loading={busy} onClick={download}>
        {label}
      </Button>
      {error ? <span className="field__error">{error}</span> : null}
    </>
  );
}

/** Момент запису для хронології: дата виконання, інакше дата створення; новіші — вгорі. */
const recordMoment = (r: MedicalRecord): string => r.performedDate ?? kyivDateOf(r.createdAt);

function RecordView({ record }: { record: MedicalRecord }) {
  const versions = record.versions ?? [];
  const latest = versions.at(-1);
  const title = record.name ?? (record.reasonForVisit ? 'Огляд' : record.recordType);
  const date = record.performedDate ? formatKyivDate(`${record.performedDate}T12:00:00Z`) : formatKyivDate(record.createdAt);
  const attachments = latest?.attachmentIds ?? [];
  return (
    <li className="timeline__item">
      <div className="timeline__body">
        <span className="timeline__when">
          {record.recordType} · {date}
          {record.erroneous ? ' · позначено як помилковий' : ''}
        </span>
        <h3>{title}</h3>
        {record.reasonForVisit ? <span>Причина звернення: {record.reasonForVisit}</span> : null}
        {record.examinationResults ? <span>Результати огляду: {record.examinationResults}</span> : null}
        {record.diagnosis ? <span>Діагноз: {record.diagnosis}</span> : null}
        {record.treatment ? <span>Лікування: {record.treatment}</span> : null}
        {record.conclusion ? <span>{record.conclusion}</span> : null}
        {versions.length > 1 ? (
          <details>
            <summary>Попередні версії ({versions.length - 1})</summary>
            <ul>
              {versions.slice(0, -1).map((v) => (
                <li key={v.versionId} className="list__meta">
                  {formatKyivDate(v.createdAt)} – {v.reason}
                  {(v.attachmentIds ?? []).map((id, i) => (
                    <AttachmentButton key={id} recordId={record.id} versionId={v.versionId} attachmentId={id} label={`Завантажити файл ${i + 1} (версія від ${formatKyivDate(v.createdAt)})`} />
                  ))}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <div className="row timeline__files">
        {latest
          ? attachments.map((id, i) => <AttachmentButton key={id} recordId={record.id} versionId={latest.versionId} attachmentId={id} label={attachments.length > 1 ? `Завантажити файл ${i + 1}` : 'Завантажити файл'} />)
          : null}
      </div>
    </li>
  );
}

function DeathDialog({ petId, open, onClose, onDone }: { petId: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const { api } = useApp();
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function confirm() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Вкажіть дату смерті.');
    setError(undefined);
    setFormError(undefined);
    setBusy(true);
    try {
      await api.call('recordPetDeath', { path: { petId }, body: { eventDate: date, ...(time ? { eventTime: time } : {}) } });
      onDone();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} title="Підтвердження смерті тварини" onClose={onClose}>
      <p>Після підтвердження майбутні прийоми тварини буде скасовано, а нові записи стануть недоступними. Медична історія зберігається.</p>
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      <Field label="Дата смерті" type="date" value={date} onChange={(e) => setDate(e.target.value)} error={error} />
      <Field label="Час (якщо відомий)" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      <div className="form-actions">
        <Button loading={busy} onClick={confirm}>
          Підтвердити
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Не підтверджувати
        </Button>
      </div>
    </Dialog>
  );
}

/** Картка тварини; медична частина — лише для клієнта-власника та ветеринара (REQ-F-054). */
export function PetCardView({ petId, role }: { petId: string; role: Role }) {
  const { api } = useApp();
  const medical = role !== 'administrator';
  const pet = useResource(() => api.call<PetData>('getPet', { path: { petId } }), [petId]);
  const records = useResource(() => api.call<Items<MedicalRecord>>('listPetMedicalRecords', { path: { petId } }), [petId], medical);
  const recommendations = useResource(() => api.call<Items<Recommendation>>('listPetRecommendations', { path: { petId } }), [petId], role === 'client');
  const referrals = useResource(() => api.call<Items<Referral>>('listPetReferrals', { path: { petId } }), [petId], role === 'client');
  const [deathOpen, setDeathOpen] = useState(false);
  const data = pet.data;

  return (
    <main id="main" className="container page stack">
      <DataState loading={pet.loading} error={pet.error} onRetry={pet.reload} emptyTitle="">
        {data ? (
          <>
            <PageHead
              title={data.name}
              lead={`${data.species}${data.sex ? `, ${data.sex.toLowerCase()}` : ''}`}
              actions={
                <>
                  {data.deceased ? <span className="badge badge--muted">Тварина загинула</span> : null}
                  {data.ownershipClosed ? <span className="badge badge--muted">Опіку припинено</span> : null}
                  {data.dataConfirmed === false ? <span className="badge">Дані очікують перевірки</span> : null}
                </>
              }
            />
            <dl className="kv">
              <dt>Порода</dt>
              <dd>{data.breedUnknown ? 'Невідома' : (data as { breed?: string }).breed ?? '–'}</dd>
              <dt>Народження</dt>
              <dd>{(data as { birthDate?: string }).birthDate ? formatKyivDate(`${(data as { birthDate?: string }).birthDate}T12:00:00Z`) : (data as { birthYear?: number }).birthYear ?? 'Невідоме'}</dd>
              {(data as { microchip?: string }).microchip ? (
                <>
                  <dt>Мікрочип</dt>
                  <dd>{(data as { microchip?: string }).microchip}</dd>
                </>
              ) : null}
            </dl>
            {role === 'veterinarian' ? (
              <div className="row">
                <ButtonLink to={`/staff/vet/pets/${petId}/results`} variant="secondary">
                  Додати результат обстеження
                </ButtonLink>
                {!data.deceased ? (
                  <Button variant="danger" onClick={() => setDeathOpen(true)}>
                    Позначити смерть
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </DataState>

      {medical ? (
        <section className="section" aria-labelledby="records-title">
          <h2 id="records-title">Медична історія</h2>
          <DataState loading={records.loading} error={records.error} onRetry={records.reload} empty={(records.data?.items.length ?? 0) === 0} emptyTitle="Медичних записів ще немає">
            <ul className="timeline">
              {[...(records.data?.items ?? [])]
                .sort((a, b) => (recordMoment(b) < recordMoment(a) ? -1 : recordMoment(b) > recordMoment(a) ? 1 : 0))
                .map((r) => (
                  <RecordView key={r.id} record={r} />
                ))}
            </ul>
          </DataState>
        </section>
      ) : null}

      {role === 'client' ? (
        <>
          <section className="section" aria-labelledby="rec-title">
            <h2 id="rec-title">Рекомендації лікаря</h2>
            <DataState loading={recommendations.loading} error={recommendations.error} onRetry={recommendations.reload} empty={(recommendations.data?.items.length ?? 0) === 0} emptyTitle="Рекомендацій немає">
              <ul className="list">
                {recommendations.data?.items.map((r) => (
                  <li key={r.id}>
                    <div className="list__main">
                      <strong>{r.recommendationText}</strong>
                      <span className="list__meta">
                        {r.format} · {dateOnly(r.recommendedDate)}
                      </span>
                      {r.homeInstruction ? <span>Інструкція: {r.homeInstruction}</span> : null}
                      {r.bookingGuidance ? <span>Рекомендація щодо запису: {r.bookingGuidance}</span> : null}
                    </div>
                    {r.canceled ? <span className="badge badge--muted">Скасована</span> : null}
                  </li>
                ))}
              </ul>
            </DataState>
          </section>
          <section className="section" aria-labelledby="ref-title">
            <h2 id="ref-title">Направлення</h2>
            <DataState loading={referrals.loading} error={referrals.error} onRetry={referrals.reload} empty={(referrals.data?.items.length ?? 0) === 0} emptyTitle="Направлень немає">
              <ul className="list">
                {referrals.data?.items.map((r) => (
                  <li key={r.id}>
                    <div className="list__main">
                      <strong>{r.prescribed}</strong>
                      <span className="list__meta">
                        {r.direction} · {dateOnly(r.issuedDate)}
                      </span>
                      {r.institution ? <span>Установа: {r.institution}</span> : null}
                    </div>
                    {r.annulled ? <span className="badge badge--muted">Анульоване</span> : null}
                  </li>
                ))}
              </ul>
            </DataState>
          </section>
        </>
      ) : null}

      <p>
        <Link to={BACK[role]}>← Назад</Link>
      </p>
      <DeathDialog
        petId={petId}
        open={deathOpen}
        onClose={() => setDeathOpen(false)}
        onDone={() => {
          setDeathOpen(false);
          pet.reload();
        }}
      />
    </main>
  );
}
