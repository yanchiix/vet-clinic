import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../app/context.tsx';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { CheckField, Field } from '../../components/ui/Field.tsx';
import { errorText } from '../../lib/useResource.ts';
import { useTitle } from '../../lib/useTitle.ts';

/** Самостійне додавання тварини клієнтом (REQ-F-022): потрібне підтвердження наявності паспорта. */
export function PetForm() {
  useTitle('Додати тварину');
  const { api } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [species, setSpecies] = useState('');
  const [sex, setSex] = useState('');
  const [breed, setBreed] = useState('');
  const [breedUnknown, setBreedUnknown] = useState(false);
  const [birthDate, setBirthDate] = useState('');
  const [birthUnknown, setBirthUnknown] = useState(false);
  const [document, setDocument] = useState('');
  const [microchip, setMicrochip] = useState('');
  const [passport, setPassport] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;
    const next: Record<string, string> = {};
    if (name.trim() === '') next['name'] = 'Вкажіть кличку.';
    if (species.trim() === '') next['species'] = 'Вкажіть вид тварини.';
    if (sex === '') next['sex'] = 'Оберіть стать.';
    if (!breedUnknown && breed.trim() === '') next['breed'] = 'Вкажіть породу або позначте, що вона невідома.';
    if (!birthUnknown && birthDate === '') next['birth'] = 'Вкажіть дату народження або позначте, що вона невідома.';
    if (microchip !== '' && !/^[0-9]{15}$/.test(microchip)) next['microchip'] = 'Номер мікрочипа – 15 цифр.';
    if (!passport) next['passport'] = 'Підтвердіть, що паспорт тварини є в наявності.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    busyRef.current = true;
    setBusy(true);
    setFormError(undefined);
    try {
      await api.call('createPet', {
        body: {
          name: name.trim(),
          species: species.trim(),
          sex,
          ...(breedUnknown ? { breedUnknown: true } : { breed: breed.trim() }),
          ...(birthUnknown ? { birthUnknown: true } : { birthDate }),
          ...(document.trim() ? { passportNumber: document.trim() } : {}),
          ...(microchip ? { microchip } : {}),
          passportAvailableConfirmed: true,
        },
      });
      navigate('/cabinet');
    } catch (error) {
      setFormError(errorText(error));
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <main id="main" className="container page page-narrow stack">
      <PageHead title="Додати тварину" lead="Працівник клініки перевірить дані картки." />
      {formError ? <Alert tone="danger">{formError}</Alert> : null}
      <form className="panel form" onSubmit={submit} noValidate>
        <div className="form-grid form-grid--2">
          <Field label="Кличка" name="name" value={name} onChange={(e) => setName(e.target.value)} error={errors['name']} />
          <Field label="Вид" name="species" value={species} onChange={(e) => setSpecies(e.target.value)} error={errors['species']} hint="Наприклад: кіт, собака." />
        </div>
        <Field label="Стать" control="select" value={sex} onChange={(e) => setSex(e.target.value)} error={errors['sex']}>
          <option value="">Оберіть…</option>
          <option value="Самець">Самець</option>
          <option value="Самка">Самка</option>
          <option value="Невідомо">Невідомо</option>
        </Field>
        <div>
          {breedUnknown ? null : <Field label="Порода" name="breed" value={breed} onChange={(e) => setBreed(e.target.value)} error={errors['breed']} />}
          <CheckField label="Порода невідома" checked={breedUnknown} onChange={(e) => setBreedUnknown(e.target.checked)} error={breedUnknown ? undefined : undefined} />
        </div>
        <div>
          {birthUnknown ? null : <Field label="Дата народження" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} error={errors['birth']} />}
          <CheckField label="Дата народження невідома" checked={birthUnknown} onChange={(e) => setBirthUnknown(e.target.checked)} />
        </div>
        <div className="form-grid form-grid--2">
          <Field label="Номер мікрочипа" name="microchip" inputMode="numeric" value={microchip} onChange={(e) => setMicrochip(e.target.value)} error={errors['microchip']} hint="15 цифр, якщо є." />
          <Field label="Номер документа" name="document" value={document} onChange={(e) => setDocument(e.target.value)} hint="Необов’язково." />
        </div>
        <CheckField label="Ветеринарний паспорт тварини є в наявності" checked={passport} onChange={(e) => setPassport(e.target.checked)} error={errors['passport']} />
        <div className="form-actions">
          <Button type="submit" loading={busy}>
            Додати тварину
          </Button>
        </div>
      </form>
    </main>
  );
}
