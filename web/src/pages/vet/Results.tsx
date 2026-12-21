import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10_000_000;
const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXT = /\.(pdf|jpe?g|png)$/i;
const TYPES_WITH_PRODUCT = new Set(['щеплення', 'обробка']);

/** Перевірка файлів до надсилання (REQ-F-057); остаточну перевірку формату виконує сервер. */
export function checkFiles(files: File[]): string | undefined {
  if (files.length > MAX_FILES) return `Не більше ${MAX_FILES} файлів у версії запису.`;
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) return `Файл «${file.name}» завеликий: розмір має бути не більше 10 000 000 байтів.`;
    if (!ALLOWED_TYPES.has(file.type) && !ALLOWED_EXT.test(file.name)) return `Файл «${file.name}» має недозволений формат: потрібні PDF, JPEG або PNG.`;
    if (file.type !== '' && !ALLOWED_TYPES.has(file.type)) return `Файл «${file.name}» має недозволений формат: потрібні PDF, JPEG або PNG.`;
  }
  return undefined;
}

/** Результат аналізу, обстеження, щеплення чи обробки з файлами (REQ-F-056). */
export function PetResults() {
  useTitle('Результати обстежень');
  const { petId = '' } = useParams();
  const { api } = useApp();
  const [recordType, setRecordType] = useState('');
  const [name, setName] = useState('');
  const [performedDate, setPerformedDate] = useState('');
  const [productName, setProductName] = useState('');
  const [conclusion, setConclusion] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [fileError, setFileError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    setFiles(Array.from(event.target.files ?? []));
    setFileError(undefined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    const next: Record<string, string> = {};
    if (recordType === '') next['type'] = 'Оберіть тип запису.';
    if (name.trim() === '') next['name'] = 'Вкажіть назву.';
    if (performedDate === '') next['date'] = 'Вкажіть дату виконання.';
    if (TYPES_WITH_PRODUCT.has(recordType) && productName.trim() === '') next['product'] = 'Вкажіть назву препарату.';
    setErrors(next);
    const problem = checkFiles(files);
    setFileError(problem);
    if (Object.keys(next).length > 0 || problem) return;
    busyRef.current = true;
    setBusy(true);
    setFormError(undefined);
    try {
      const form = new FormData();
      form.set('record', JSON.stringify({ recordType, name: name.trim(), performedDate, ...(TYPES_WITH_PRODUCT.has(recordType) ? { productName: productName.trim() } : {}), ...(conclusion.trim() ? { conclusion } : {}) }));
      for (const file of files) form.append('files', file);
      await api.call('createMedicalRecordWithAttachments', { path: { petId }, form });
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
      <PageHead title="Результати обстежень" lead="До 5 файлів PDF, JPEG або PNG, кожен до 10 000 000 байтів." />
      {saved ? (
        <div className="stack-sm">
          <Alert tone="success">Результат збережено.</Alert>
          <p>
            <Link to={`/staff/vet/pets/${petId}`}>До картки тварини</Link>
          </p>
        </div>
      ) : (
        <>
          {formError || fileError ? <Alert tone="danger">{fileError ?? formError}</Alert> : null}
          <form className="panel form" onSubmit={submit} noValidate>
            <Field label="Тип запису" control="select" value={recordType} onChange={(e) => setRecordType(e.target.value)} error={errors['type']}>
              <option value="">Оберіть…</option>
              <option value="аналіз">аналіз</option>
              <option value="обстеження">обстеження</option>
              <option value="щеплення">щеплення</option>
              <option value="обробка">обробка</option>
            </Field>
            <Field label="Назва" value={name} onChange={(e) => setName(e.target.value)} error={errors['name']} />
            <Field label="Дата виконання" type="date" value={performedDate} onChange={(e) => setPerformedDate(e.target.value)} error={errors['date']} />
            {TYPES_WITH_PRODUCT.has(recordType) ? <Field label="Назва препарату" value={productName} onChange={(e) => setProductName(e.target.value)} error={errors['product']} /> : null}
            <Field label="Висновок" control="textarea" value={conclusion} onChange={(e) => setConclusion(e.target.value)} />
            <Field label="Файли" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={pick} />
            <div className="form-actions">
              <Button type="submit" loading={busy}>
                Зберегти результат
              </Button>
            </div>
          </form>
        </>
      )}
    </main>
  );
}
