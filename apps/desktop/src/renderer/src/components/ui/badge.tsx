import { cn } from '@/lib/utils';

const tones = {
  neutral: 'bg-[var(--bg-muted)] text-[var(--fg-muted)]',
  brand: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  green: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  yellow: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  red: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: keyof typeof tones;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
