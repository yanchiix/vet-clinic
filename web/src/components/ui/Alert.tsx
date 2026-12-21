import type { ReactNode } from 'react';

export type AlertTone = 'danger' | 'success' | 'info';
/** Помилки оголошуються як alert; успіх і інформація — як status. */
export function Alert({ tone = 'info', children }: { tone?: AlertTone; children?: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`alert alert--${tone}`}>
      {children}
    </div>
  );
}
