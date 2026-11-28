import Link from 'next/link';
import type { ComponentPropsWithoutRef, ComponentType, ReactNode } from 'react';

type MDXComponents = Record<string, ComponentType<never>>;

function Callout({
  type = 'note',
  title,
  children,
}: {
  type?: 'note' | 'warning' | 'tip';
  title?: string;
  children: ReactNode;
}) {
  const styles = {
    note: 'border-indigo-300 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/40',
    tip: 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40',
    warning: 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40',
  }[type];
  const label = title ?? { note: 'Note', tip: 'Tip', warning: 'Warning' }[type];
  return (
    <aside
      aria-label={label}
      className={`not-prose my-6 rounded-lg border-l-4 px-4 py-3 ${styles}`}
    >
      <p className="text-sm font-semibold text-slate-900 dark:text-white">{label}</p>
      <div className="mt-1 text-sm text-slate-700 dark:text-slate-300 [&_a]:font-medium [&_a]:text-indigo-700 [&_a]:underline dark:[&_a]:text-indigo-300 [&_code]:rounded [&_code]:bg-white/70 [&_code]:px-1 [&_code]:font-mono dark:[&_code]:bg-slate-800 [&_p+p]:mt-2">
        {children}
      </div>
    </aside>
  );
}

function A({ href = '', ...props }: ComponentPropsWithoutRef<'a'>) {
  if (href.startsWith('/') || href.startsWith('#')) return <Link href={href} {...props} />;
  return <a href={href} rel="noopener" {...props} />;
}

/** Wide tables and code blocks scroll horizontally; tabIndex makes them keyboard-scrollable. */
function Table(props: ComponentPropsWithoutRef<'table'>) {
  return (
    <div className="overflow-x-auto" tabIndex={0}>
      <table {...props} />
    </div>
  );
}

function Pre(props: ComponentPropsWithoutRef<'pre'>) {
  return <pre tabIndex={0} {...props} />;
}

const components: MDXComponents = { a: A, table: Table, pre: Pre, Callout };

export function useMDXComponents(): MDXComponents {
  return components;
}
