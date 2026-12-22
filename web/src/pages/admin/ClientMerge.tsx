import { useState, type FormEvent } from 'react';
import { useApp } from '../../app/context.tsx';
import { ApiError } from '../../api/errors.ts';
import { PageHead } from '../../components/shared/PageHead.tsx';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button, ButtonLink } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { CheckField, Field } from '../../components/ui/Field.tsx';
import { newKey } from '../../lib/id.ts';
import { normalizePhone } from '../../lib/phone.ts';
import { errorText } from '../../lib/useResource.ts';
import { useSubmitGuard } from '../../lib/useSubmitGuard.ts';
import { useTitle } from '../../lib/useTitle.ts';

type Found = { id: string; firstName: string; lastName: string; phone: string; mergedInto?: string };
type Party = { id: string; firstName: string; lastName: string; phone: string; hasPassword: boolean; archived: boolean };
type Issue = { code: string; message: string };
type Preview = {
  keptClient: Party;
  duplicateClient: Party;
  pets: { id: string; name: string; species: string; deceased?: boolean; ownershipClosed?: boolean }[];
  appointmentsByStatus: Record<string, number>;
  waitingListItems: { recommendationId: string; petId: string; petName: string; recommendedDate?: string; relativeDays?: number; hasLinkedAppointment: boolean }[];
  conflicts: Issue[];
  warnings: Issue[];
  previewDigest: string;
};
type MergeResult = { keptClientId: string; duplicateClientId: string; mergedAt: string; movedPets: number; movedAppointments: number };
type Side = 'kept' | 'duplicate';

const PHONE_ERROR = 'Вкажіть номер у форматі +380XXXXXXXXX.';
const SIDES = {
  kept: { field: 'Телефон залишуваного профілю', search: 'Знайти залишуваний профіль', pick: 'Обрати як залишуваний', word: 'залишуваний' },
  duplicate: { field: 'Телефон профілю-дубля', search: 'Знайти профіль-дубль', pick: 'Обрати як дубль', word: 'дубль' },
} as const;

const PartyLine = ({ label, party }: { label: string; party: Pick<Party, 'firstName' | 'lastName' | 'phone'> }) => (
  <p>
    {label}: <strong>{party.lastName} {party.firstName}</strong>, <span>{party.phone}</span>
  </p>
);

const waitingText = (item: Preview['waitingListItems'][number]) =>
  item.recommendedDate ? `рекомендована дата ${item.recommendedDate}` : item.relativeDays !== undefined ? `через ${item.relativeDays} дн. після події` : 'дата уточнюється';

/** REQ-F-090: адміністратор переглядає наслідки об’єднання й явно підтверджує незворотну операцію. Медичний зміст не запитується. */
export function AdminClientMerge() {
  useTitle('Об’єднання профілів');
  const { api } = useApp();
  const [phones, setPhones] = useState<Record<Side, string>>({ kept: '', duplicate: '' });
  const [found, setFound] = useState<Partial<Record<Side, Found[]>>>({});
  const [chosen, setChosen] = useState<Partial<Record<Side, Found>>>({});
  const [sideError, setSideError] = useState<Partial<Record<Side, string>>>({});
  const [preview, setPreview] = useState<Preview>();
  const [reason, setReason] = useState('');
  const [check, setCheck] = useState<'positive' | 'negative' | undefined>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [done, setDone] = useState<MergeResult>();
  const guard = useSubmitGuard();

  const closeConfirm = () => {
    setConfirmOpen(false);
    setUnderstood(false);
  };

  const resetPreview = () => {
    setPreview(undefined);
    setError(undefined);
    setNotice(undefined);
    closeConfirm();
  };

  async function search(side: Side, event: FormEvent) {
    event.preventDefault();
    const phone = normalizePhone(phones[side]);
    if (!phone) return setSideError((s) => ({ ...s, [side]: PHONE_ERROR }));
    setSideError((s) => ({ ...s, [side]: undefined }));
    try {
      const response = await api.call<{ items: Found[] }>('searchClients', { query: { phone } });
      setFound((f) => ({ ...f, [side]: response.items }));
    } catch (e) {
      setSideError((s) => ({ ...s, [side]: errorText(e) }));
    }
  }

  function pick(side: Side, profile: Found) {
    setChosen((c) => ({ ...c, [side]: profile }));
    setFound((f) => ({ ...f, [side]: undefined }));
    resetPreview();
  }

  async function loadPreview() {
    if (!chosen.kept || !chosen.duplicate || guard.isRunning()) return;
    guard.begin();
    try {
      setError(undefined);
      setPreview(await api.call<Preview>('previewClientMerge', { path: { clientId: chosen.kept.id }, query: { duplicateClientId: chosen.duplicate.id } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      guard.end();
    }
  }

  async function submit(result: 'positive' | 'negative') {
    if (!preview || guard.isRunning()) return;
    guard.begin();
    setError(undefined);
    setNotice(undefined);
    const body = {
      duplicateClientId: preview.duplicateClient.id,
      reason: reason.trim(),
      documentCheckResult: result,
      ...(result === 'positive' ? { confirmIrreversible: true } : {}),
      previewDigest: preview.previewDigest,
      idempotencyKey: newKey(),
    };
    try {
      setDone(await api.call<MergeResult>('mergeClientProfiles', { path: { clientId: preview.keptClient.id }, body }));
      setConfirmOpen(false);
    } catch (e) {
      closeConfirm();
      if (e instanceof ApiError && e.code === 'identity_not_confirmed') {
        setNotice('Особу не підтверджено. Об’єднання не виконано; результат перевірки збережено.');
      } else if (e instanceof ApiError && e.code === 'merge_preview_stale') {
        setNotice('Стан профілів змінився після перегляду. Наслідки оновлено: перегляньте їх і підтвердіть об’єднання ще раз.');
        guard.end();
        await loadPreview();
        return;
      } else {
        setError(e instanceof ApiError && e.status === 409 ? e.message : errorText(e));
      }
    } finally {
      guard.end();
    }
  }

  const blocked = (preview?.conflicts.length ?? 0) > 0;
  const hasReason = reason.trim() !== '';

  function picker(side: Side) {
    const t = SIDES[side];
    const other: Side = side === 'kept' ? 'duplicate' : 'kept';
    return (
      <form className="panel form stack-sm" onSubmit={(e) => search(side, e)} noValidate>
        <Field label={t.field} type="tel" inputMode="tel" value={phones[side]} onChange={(e) => setPhones((p) => ({ ...p, [side]: e.target.value }))} error={sideError[side]} hint="У форматі +380XXXXXXXXX" />
        <div className="form-actions">
          <Button type="submit" variant="secondary">
            {t.search}
          </Button>
        </div>
        {chosen[side] ? (
          <p>
            Обрано ({t.word}): <strong>{chosen[side].lastName} {chosen[side].firstName}</strong>, <span>{chosen[side].phone}</span>
          </p>
        ) : null}
        {found[side] ? (
          found[side].length === 0 ? (
            <p>Профіль із таким номером не знайдено.</p>
          ) : (
            <ul className="list">
              {found[side].map((c) => (
                <li key={c.id}>
                  <div className="list__main">
                    <strong>
                      {c.lastName} {c.firstName}
                    </strong>
                    <span className="list__meta">{c.phone}</span>
                  </div>
                  {chosen[other]?.id === c.id ? (
                    <p>Цей профіль уже обрано як {SIDES[other].word}.</p>
                  ) : c.mergedInto ? (
                    <p>Профіль архівовано після об’єднання.</p>
                  ) : (
                    <Button small variant="secondary" onClick={() => pick(side, c)}>
                      {t.pick}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </form>
    );
  }

  if (done) {
    return (
      <main id="main" className="container page page-narrow stack">
        <PageHead title="Об’єднання профілів" />
        <Alert tone="success">
          Профілі об’єднано. Перенесено карток: {done.movedPets}, прийомів: {done.movedAppointments}.
        </Alert>
        <div className="row">
          <ButtonLink to="/staff/admin" variant="secondary">
            До кабінету
          </ButtonLink>
        </div>
      </main>
    );
  }

  return (
    <main id="main" className="container page stack">
      <PageHead title="Об’єднання профілів" lead="Прийоми й картки тварин профілю-дубля переходять до залишуваного профілю. Операція незворотна." />
      <div className="form-grid form-grid--2">
        {picker('kept')}
        {picker('duplicate')}
      </div>
      <div className="form-actions">
        <Button disabled={!chosen.kept || !chosen.duplicate} loading={guard.busy && !preview} onClick={loadPreview}>
          Переглянути наслідки
        </Button>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="info">{notice}</Alert> : null}
      {preview ? (
        <>
          <section aria-labelledby="merge-effects" className="panel stack-sm">
            <h2 id="merge-effects">Наслідки об’єднання</h2>
            <PartyLine label="Залишається" party={preview.keptClient} />
            <PartyLine label="Буде архівовано" party={preview.duplicateClient} />
            <h3>Картки тварин</h3>
            {preview.pets.length === 0 ? (
              <p>У профілі-дублі немає карток тварин.</p>
            ) : (
              <ul className="list">
                {preview.pets.map((p) => (
                  <li key={p.id}>
                    <strong>{p.name}</strong> · {p.species}
                    {p.deceased ? <span> · Померла</span> : null}
                    {p.ownershipClosed ? <span> · Опіку припинено</span> : null}
                  </li>
                ))}
              </ul>
            )}
            <h3>Прийоми</h3>
            {Object.keys(preview.appointmentsByStatus).length === 0 ? (
              <p>Прийомів немає.</p>
            ) : (
              <ul className="list">
                {Object.entries(preview.appointmentsByStatus).map(([status, count]) => (
                  <li key={status}>
                    {status}: {count}
                  </li>
                ))}
              </ul>
            )}
            <h3>Список очікування</h3>
            {preview.waitingListItems.length === 0 ? (
              <p>Рядків списку очікування немає.</p>
            ) : (
              <ul className="list">
                {preview.waitingListItems.map((w) => (
                  <li key={w.recommendationId}>
                    {w.petName}: {waitingText(w)}
                    {w.hasLinkedAppointment ? ' (є прийом)' : ''}
                  </li>
                ))}
              </ul>
            )}
            {preview.warnings.length > 0 ? (
              <>
                <h3>Застереження</h3>
                <ul>
                  {preview.warnings.map((w) => (
                    <li key={w.code}>{w.message}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
          {blocked ? (
            <Alert tone="danger">
              {preview.conflicts.map((c) => (
                <p key={c.code}>{c.message}</p>
              ))}
            </Alert>
          ) : null}
          <div className="panel form stack-sm">
            <Field label="Причина об’єднання" control="textarea" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            <fieldset className="stack-sm">
              <legend>Результат перевірки документа</legend>
              <div className="check">
                <input id="check-positive" type="radio" name="documentCheck" checked={check === 'positive'} onChange={() => setCheck('positive')} />
                <label htmlFor="check-positive">Документ перевірено, особу підтверджено</label>
              </div>
              <div className="check">
                <input id="check-negative" type="radio" name="documentCheck" checked={check === 'negative'} onChange={() => setCheck('negative')} />
                <label htmlFor="check-negative">Особу не підтверджено</label>
              </div>
            </fieldset>
            <div className="form-actions">
              <Button disabled={blocked || !hasReason || check !== 'positive'} onClick={() => setConfirmOpen(true)}>
                Об’єднати профілі
              </Button>
              <Button variant="secondary" disabled={blocked || !hasReason || check !== 'negative'} loading={guard.busy} onClick={() => submit('negative')}>
                Зафіксувати негативну перевірку
              </Button>
            </div>
          </div>
          <Dialog
            open={confirmOpen}
            title="Підтвердження незворотного об’єднання"
            onClose={closeConfirm}
          >
            <PartyLine label="Залишається" party={preview.keptClient} />
            <PartyLine label="Буде архівовано" party={preview.duplicateClient} />
            <p>Операцію не можна скасувати: профіль-дубль буде архівовано, його вхід заблоковано, а номер залишиться зарезервованим.</p>
            <CheckField label="Розумію, що операція незворотна" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <div className="form-actions">
              <Button variant="secondary" onClick={closeConfirm}>
                Скасувати
              </Button>
              <Button variant="danger" disabled={!understood} loading={guard.busy} onClick={() => submit('positive')}>
                Підтвердити об’єднання
              </Button>
            </div>
          </Dialog>
        </>
      ) : null}
    </main>
  );
}
