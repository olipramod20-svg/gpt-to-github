import type { ReactNode } from 'react';

export interface PlaceholderProps {
  title: string;
  subtitle?: string;
  statusLabel: string;
  statusTone?: 'neutral' | 'setup';
  children: ReactNode;
}

export function Placeholder({
  title,
  subtitle,
  statusLabel,
  statusTone = 'neutral',
  children,
}: PlaceholderProps) {
  return (
    <section className="card" aria-label={title}>
      <div className="card-header">
        <div>
          <h2 className="card-title">{title}</h2>
          {subtitle ? <p className="card-subtitle">{subtitle}</p> : null}
        </div>
        <span className="status-pill">
          <span
            className={
              statusTone === 'setup'
                ? 'status-dot status-dot--setup'
                : 'status-dot'
            }
            aria-hidden="true"
          />
          {statusLabel}
        </span>
      </div>
      {children}
    </section>
  );
}
