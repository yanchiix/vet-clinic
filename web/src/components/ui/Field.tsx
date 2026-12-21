import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

interface FieldBase {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}
type InputProps = FieldBase & { control?: 'input' } & InputHTMLAttributes<HTMLInputElement>;
type SelectProps = FieldBase & { control: 'select'; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>;
type TextareaProps = FieldBase & { control: 'textarea' } & TextareaHTMLAttributes<HTMLTextAreaElement>;
export type FieldProps = InputProps | SelectProps | TextareaProps;

/** Поле форми: підпис, підказка й помилка пов’язані з елементом (aria-describedby, aria-invalid). */
export function Field(props: FieldProps) {
  const { label, error, hint, control = 'input', ...rest } = props as FieldBase & { control?: string } & Record<string, unknown>;
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const common = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': [errorId, hintId].filter(Boolean).join(' ') || undefined, className: 'field__control' };
  let element: ReactNode;
  if (control === 'select') element = <select {...(rest as SelectHTMLAttributes<HTMLSelectElement>)} {...common} />;
  else if (control === 'textarea') element = <textarea {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)} {...common} />;
  else element = <input {...(rest as InputHTMLAttributes<HTMLInputElement>)} {...common} />;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {element}
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CheckField({ label, error, ...rest }: { label: string; error?: string | undefined } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="field">
      <div className="check">
        <input {...rest} id={id} type="checkbox" aria-invalid={error ? true : undefined} aria-describedby={errorId} />
        <label htmlFor={id}>{label}</label>
      </div>
      {error ? (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
