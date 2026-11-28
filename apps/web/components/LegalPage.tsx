import type { ReactNode } from 'react';
import { CONTAINER, PROSE } from '@/lib/ui';

/** Date the legal texts were last revised. Update it whenever their content changes. */
export const LEGAL_LAST_UPDATED = '2026-11-28';

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const updated = new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${LEGAL_LAST_UPDATED}T00:00:00Z`));
  return (
    <div className={`${CONTAINER} max-w-3xl py-16`}>
      <article className={PROSE}>
        <h1>{title}</h1>
        <p className="text-sm">
          Last updated: <time dateTime={LEGAL_LAST_UPDATED}>{updated}</time>
        </p>
        {children}
      </article>
    </div>
  );
}
