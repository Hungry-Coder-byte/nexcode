import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  children,
  title,
  description,
  className,
  hideClose,
  onEscapeKeyDown,
}: {
  children: React.ReactNode;
  title: string;
  description?: string;
  className?: string;
  hideClose?: boolean;
  onEscapeKeyDown?: (e: KeyboardEvent) => void;
}) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" />
      <D.Content
        onEscapeKeyDown={onEscapeKeyDown}
        className={cn(
          'fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(92vw,560px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg)] p-5 shadow-2xl',
          className,
        )}
      >
        <D.Title className="text-base font-semibold">{title}</D.Title>
        {description ? (
          <D.Description className="mt-1 text-sm text-[var(--fg-muted)]">
            {description}
          </D.Description>
        ) : (
          <D.Description className="sr-only">{title}</D.Description>
        )}
        <div className="mt-4">{children}</div>
        {!hideClose && (
          <D.Close
            aria-label="Close"
            className="absolute right-3 top-3 rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-muted)]"
          >
            <X size={16} />
          </D.Close>
        )}
      </D.Content>
    </D.Portal>
  );
}
