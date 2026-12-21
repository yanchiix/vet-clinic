import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import type { Items, PetSummary } from '../../api/types.ts';
import { errorText } from '../../lib/useResource.ts';
import { Alert } from '../ui/Alert.tsx';
import { Button } from '../ui/Button.tsx';
import { DataState } from '../ui/DataState.tsx';
import { Field } from '../ui/Field.tsx';
import { PageHead } from './PageHead.tsx';

/** Пошук тварин за кличкою або номером мікрочипа (REQ-F-035). */
export function PetSearchView({ basePath }: { basePath: string }) {
  const { api } = useApp();
  const [namePart, setNamePart] = useState('');
  const [microchip, setMicrochip] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [result, setResult] = useState<PetSummary[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (namePart.trim() === '' && microchip.trim() === '') return setFieldError('Вкажіть кличку або номер мікрочипа.');
    if (microchip.trim() !== '' && !/^[0-9]{15}$/.test(microchip.trim())) return setFieldError('Номер мікрочипа – 15 цифр.');
    setFieldError(undefined);
    setError(undefined);
    setBusy(true);
    try {
      const response = await api.call<Items<PetSummary>>('searchPets', { query: { namePart: namePart.trim() || undefined, microchip: microchip.trim() || undefined } });
      setResult(response.items);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="container page stack">
      <PageHead title="Пошук тварин" lead="За кличкою або номером мікрочипа." />
      <form className="panel form form-grid form-grid--2" onSubmit={search} noValidate>
        <Field label="Кличка" value={namePart} onChange={(e) => setNamePart(e.target.value)} error={fieldError} />
        <Field label="Номер мікрочипа" inputMode="numeric" value={microchip} onChange={(e) => setMicrochip(e.target.value)} />
        <div className="form-actions" style={{ gridColumn: '1 / -1' }}>
          <Button type="submit" loading={busy}>
            Знайти
          </Button>
        </div>
      </form>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {result ? (
        <DataState empty={result.length === 0} emptyTitle="Тварин не знайдено">
          <ul className="list">
            {result.map((p) => (
              <li key={p.id}>
                <div className="list__main">
                  <Link to={`${basePath}/${p.id}`}>{p.name}</Link>
                  <span className="list__meta">{p.species}</span>
                </div>
                <div className="row">
                  {p.deceased ? <span className="badge badge--muted">Тварина загинула</span> : null}
                  {p.ownershipClosed ? <span className="badge badge--muted">Опіку припинено</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </DataState>
      ) : null}
    </main>
  );
}
