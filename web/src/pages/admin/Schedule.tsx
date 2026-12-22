import { useEffect, useState } from 'react';
import { ApiError } from '../../api/errors.ts';
import { useApp } from '../../app/context.tsx';
import type { Items, StaffAccount } from '../../api/types.ts';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { DataState } from '../../components/ui/DataState.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { errorText, useResource } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';
import { useSubmitGuard } from '../../lib/useSubmitGuard.ts';

interface Interval {
  start: string;
  end: string;
}

/** Розклад ветеринара на конкретну дату (REQ-F-036). */
export function AdminSchedule() {
  useTitle('Розклад');
  const { api } = useApp();
  const staff = useResource(() => api.call<Items<StaffAccount>>('listStaffAccounts'), []);
  const [vetId, setVetId] = useState('');
  const [date, setDate] = useState('');
  const ready = vetId !== '' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  // 404 за контрактом означає, що розклад на дату ще не задано: це порожній розклад, а не помилка (REQ-F-036).
  const schedule = useResource(
    () =>
      api.call<{ intervals: Interval[] }>('getStaffScheduleForDate', { path: { staffId: vetId, date } }).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return { intervals: [] };
        throw e;
      }),
    [vetId, date],
    ready,
  );
  const [intervals, setIntervals] = useState<Interval[]>([]);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [formError, setFormError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const { busy, isRunning, begin, end } = useSubmitGuard();

  useEffect(() => {
    if (schedule.data) {
      setIntervals(schedule.data.intervals.map((i) => ({ ...i })));
      setErrors({});
      setSaved(false);
    }
  }, [schedule.data]);

  const update = (index: number, patch: Partial<Interval>) => {
    setSaved(false);
    setIntervals((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  async function save() {
    if (isRunning()) return;
    const next: Record<number, string> = {};
    intervals.forEach((item, i) => {
      if (item.start === '' || item.end === '') next[i] = 'Вкажіть початок і кінець інтервалу.';
      else if (item.end <= item.start) next[i] = 'Кінець має бути пізніше початку.';
    });
    const sorted = intervals.map((item, i) => ({ ...item, i })).sort((a, b) => a.start.localeCompare(b.start));
    for (let k = 1; k < sorted.length; k++) if (sorted[k]!.start < sorted[k - 1]!.end && next[sorted[k]!.i] === undefined) next[sorted[k]!.i] = 'Інтервали не повинні перетинатися.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    begin();
    setFormError(undefined);
    try {
      await api.call('setStaffScheduleForDate', { path: { staffId: vetId, date }, body: { intervals: intervals.map(({ start, end }) => ({ start, end })) } });
      setSaved(true);
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      end();
    }
  }

  const vets = (staff.data?.items ?? []).filter((s) => s.role === 'veterinarian');
  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Розклад" lead="Робочі інтервали ветеринара на дату за київським часом." />
      <DataState loading={staff.loading} error={staff.error} onRetry={staff.reload} empty={vets.length === 0} emptyTitle="Ветеринарів ще немає. Створіть обліковий запис на сторінці «Працівники».">
        <div className="form-grid form-grid--2">
          <Field label="Ветеринар" control="select" value={vetId} onChange={(e) => setVetId(e.target.value)}>
            <option value="">Оберіть…</option>
            {vets.map((v) => (
              <option key={v.id} value={v.id}>
                {v.login}
              </option>
            ))}
          </Field>
          <Field label="Дата" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {ready ? (
          <DataState loading={schedule.loading} error={schedule.error} onRetry={schedule.reload}>
            <div className="panel form" style={{ marginTop: 'var(--s4)' }}>
              {formError ? <Alert tone="danger">{formError}</Alert> : null}
              {saved ? <Alert tone="success">Розклад збережено.</Alert> : null}
              {intervals.length === 0 ? <p className="list__meta">На цю дату інтервалів немає: ветеринар не приймає.</p> : null}
              {intervals.map((item, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: інтервали не мають власного ID, поля повністю керовані станом
                <div key={index} className="form-grid form-grid--2">
                  <Field label={`Початок ${index + 1}`} type="time" value={item.start} onChange={(e) => update(index, { start: e.target.value })} />
                  <Field label={`Кінець ${index + 1}`} type="time" value={item.end} onChange={(e) => update(index, { end: e.target.value })} error={errors[index]} />
                  <div>
                    <Button small variant="ghost" onClick={() => setIntervals((c) => c.filter((_x, i) => i !== index))}>
                      Видалити інтервал {index + 1}
                    </Button>
                  </div>
                </div>
              ))}
              <div className="form-actions">
                <Button variant="secondary" onClick={() => setIntervals((c) => [...c, { start: '', end: '' }])}>
                  Додати інтервал
                </Button>
                <Button loading={busy} onClick={save}>
                  Зберегти розклад
                </Button>
              </div>
            </div>
          </DataState>
        ) : null}
      </DataState>
    </main>
  );
}
