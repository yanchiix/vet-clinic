import type { ReactNode } from 'react';

export function PageHead({ title, lead, actions }: { title: string; lead?: string | undefined; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}
