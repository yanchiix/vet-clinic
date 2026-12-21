import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/** Запис огляду за прийомом (REQ-F-055): тексти зберігаються без змін. */
export function AppointmentRecord() {
  useTitle('Запис огляду');
  const { appointmentId = '' } = useParams();
  const { api } = useApp();
  const [reason, setReason] = useState('');
  const [results, setResults] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [treatment, setTreatment] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    const next: Record<string, string> = {};
    if (reason.trim() === '') next['reason'] = 'Вкажіть причину звернення – це обов’язкове поле.';
    if (results.trim() === '') next['results'] = 'Вкажіть результати огляду – це обов’язкове поле.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    busyRef.current = true;
    setBusy(true);
    setFormError(undefined);
    try {
      await api.call('createAppointmentMedicalRecord', {
        path: { appointmentId },
        body: {
          reasonForVisit: reason,
          examinationResults: results,
          ...(diagnosis.trim() ? { diagnosis } : {}),
          ...(treatment.trim() ? { treatment } : {}),
        },
      });
      setSaved(true);
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Запис огляду" lead="Опис огляду й лікування за прийомом." />
      {saved ? (
        <div className="stack-sm">
          <Alert tone="success">Запис збережено.</Alert>
          <p>
            <Link to="/staff/vet">До прийомів</Link>
          </p>
        </div>
      ) : (
        <>
          {formError ? <Alert tone="danger">{formError}</Alert> : null}
          <form className="panel form" onSubmit={submit} noValidate>
            <Field label="Причина звернення" control="textarea" value={reason} onChange={(e) => setReason(e.target.value)} error={errors['reason']} />
            <Field label="Результати огляду" control="textarea" value={results} onChange={(e) => setResults(e.target.value)} error={errors['results']} />
            <Field label="Діагноз" control="textarea" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
            <Field label="Лікування" control="textarea" value={treatment} onChange={(e) => setTreatment(e.target.value)} />
            <div className="form-actions">
              <Button type="submit" loading={busy}>
                Зберегти запис
              </Button>
            </div>
          </form>
        </>
      )}
    </main>
  );
}
