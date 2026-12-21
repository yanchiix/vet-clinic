import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'light' | 'outline-light';
interface Common {
  variant?: ButtonVariant;
  small?: boolean;
  children?: ReactNode;
}
const cls = (variant: ButtonVariant, small: boolean | undefined) => `btn btn--${variant}${small ? ' btn--sm' : ''}`;

export interface ButtonProps extends Common, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  loading?: boolean;
}
/** Кнопка; у стані завантаження повторні натискання ігноруються (aria-disabled без втрати фокуса). */
export function Button({ variant = 'primary', small, loading, onClick, type = 'button', children, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cls(variant, small)}
      aria-busy={loading ? true : undefined}
      aria-disabled={loading || rest.disabled ? true : undefined}
      onClick={(event) => {
        if (loading || rest.disabled) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({ variant = 'primary', small, children, ...rest }: Common & LinkProps) {
  return (
    <Link {...rest} className={cls(variant, small)}>
      {children}
    </Link>
  );
}
