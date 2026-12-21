import type { ReactNode } from 'react';
import { Button } from './Button.tsx';
import { EmptyState } from './EmptyState.tsx';

export interface DataStateProps {
  loading?: boolean | undefined;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
  empty?: boolean | undefined;
  emptyTitle?: string;
  emptyAction?: ReactNode;
  children?: ReactNode;
}
/** Єдині стани даних: завантаження, помилка з повтором, порожній список, вміст. */
export function DataState({ loading, error, onRetry, empty, emptyTitle, emptyAction, children }: DataStateProps) {
  if (loading)
    return (
      <div className="state state--loading" role="status">
        <span className="spinner" aria-hidden="true" />
        <span>Завантаження…</span>
      </div>
    );
  if (error)
    return (
      <div className="state">
        <div role="alert" className="alert alert--danger">
          {error}
        </div>
        {onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            Повторити
          </Button>
        ) : null}
      </div>
    );
  if (empty) return <EmptyState title={emptyTitle ?? ""}>{emptyAction}</EmptyState>;
  return <>{children}</>;
}
