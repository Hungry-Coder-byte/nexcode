import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell, revealDelay } from '@/components/fx/PageShell';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CONTAINER } from '@/lib/ui';

export const metadata: Metadata = {
  title: 'Page not found · Nexcode',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <PageShell strength="bold">
      <div className={`${CONTAINER} flex flex-col items-center py-28 text-center`}>
        <p data-intro aria-hidden="true" className="float-slow">
          <span className="brand-gradient-text block text-8xl font-bold tracking-tighter sm:text-9xl">
            404
          </span>
        </p>
        <h1 data-intro style={revealDelay(1)} className="mt-4 text-3xl font-bold tracking-tight">
          Page not found
        </h1>
        <p
          data-intro
          style={revealDelay(2)}
          className="mt-4 max-w-md text-slate-600 dark:text-slate-400"
        >
          The page you’re looking for doesn’t exist or has moved — even our agent couldn’t find it.
        </p>
        <div data-intro style={revealDelay(3)} className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/" className={BUTTON_PRIMARY}>
            Go to the home page
          </Link>
          <Link href="/docs" className={BUTTON_SECONDARY}>
            Browse the docs
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
