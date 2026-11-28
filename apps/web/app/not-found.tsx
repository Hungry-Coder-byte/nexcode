import type { Metadata } from 'next';
import Link from 'next/link';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CONTAINER } from '@/lib/ui';

export const metadata: Metadata = {
  title: 'Page not found · Nexcode',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <div className={`${CONTAINER} flex flex-col items-center py-28 text-center`}>
      <p className="brand-gradient-text text-6xl font-bold">404</p>
      <h1 className="mt-4 text-3xl font-bold tracking-tight">Page not found</h1>
      <p className="mt-4 max-w-md text-slate-600 dark:text-slate-400">
        The page you’re looking for doesn’t exist or has moved.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Link href="/" className={BUTTON_PRIMARY}>
          Go to the home page
        </Link>
        <Link href="/docs" className={BUTTON_SECONDARY}>
          Browse the docs
        </Link>
      </div>
    </div>
  );
}
