import { useState } from 'react';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Field } from '../ui/Field.tsx';

/** Токен у фрагменті: символи, що ламають розбір `#token=…`, кодуються; решта лишається як є. */
export function linkFor(path: string, token: string): string {
  return `${window.location.origin}${path}#token=${token.replace(/[%&#+=\s]/g, encodeURIComponent)}`;
}

/**
 * Одноразове посилання: показується лише в цьому вікні й зникає після закриття
 * (не зберігається ні в сховищі браузера, ні в стані сторінки).
 */
export function SecretLinkDialog({ title, path, token, expiresAt, onClose }: { title: string; path: string; token: string | undefined; expiresAt?: string | undefined; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const link = token ? linkFor(path, token) : '';
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Dialog
      open={token !== undefined}
      title={title}
      onClose={() => {
        setCopied(false);
        onClose();
      }}
    >
      <p>Посилання показується лише один раз. Передайте його користувачеві безпечним каналом: за ним встановлюється пароль.</p>
      <Field label="Посилання" readOnly value={link} className="token-box" onFocus={(e) => e.currentTarget.select()} />
      {expiresAt ? <p className="field__hint">Дійсне до {new Date(expiresAt).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })}.</p> : null}
      <div className="form-actions">
        <Button variant="secondary" onClick={copy}>
          {copied ? 'Скопійовано' : 'Копіювати посилання'}
        </Button>
      </div>
    </Dialog>
  );
}
