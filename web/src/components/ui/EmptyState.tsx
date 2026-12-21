import type { ReactNode } from 'react';

export function EmptyState({ title, children }: { title?: string | undefined; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty__title">{title}</p>
      {children ? <div>{children}</div> : null}
    </div>
  );
}
