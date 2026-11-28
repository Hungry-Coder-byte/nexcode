import * as M from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/utils';

export const DropdownMenu = M.Root;
export const DropdownMenuTrigger = M.Trigger;
export const DropdownMenuSub = M.Sub;

export function DropdownMenuContent({ className, ...p }: M.DropdownMenuContentProps) {
  return (
    <M.Portal>
      <M.Content
        sideOffset={4}
        className={cn(
          'z-50 max-h-[60vh] min-w-[200px] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 shadow-xl',
          className,
        )}
        {...p}
      />
    </M.Portal>
  );
}

export function DropdownMenuItem({ className, ...p }: M.DropdownMenuItemProps) {
  return (
    <M.Item
      className={cn(
        'flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--bg-muted)]',
        className,
      )}
      {...p}
    />
  );
}

export function DropdownMenuLabel({ className, ...p }: M.DropdownMenuLabelProps) {
  return (
    <M.Label
      className={cn(
        'px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]',
        className,
      )}
      {...p}
    />
  );
}

export const DropdownMenuSeparator = () => <M.Separator className="my-1 h-px bg-[var(--border)]" />;

export function DropdownMenuSubTrigger({ className, ...p }: M.DropdownMenuSubTriggerProps) {
  return (
    <M.SubTrigger
      className={cn(
        'flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--bg-muted)] data-[state=open]:bg-[var(--bg-muted)]',
        className,
      )}
      {...p}
    />
  );
}

export function DropdownMenuSubContent({ className, ...p }: M.DropdownMenuSubContentProps) {
  return (
    <M.Portal>
      <M.SubContent
        className={cn(
          'z-50 max-h-[60vh] min-w-[220px] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 shadow-xl',
          className,
        )}
        {...p}
      />
    </M.Portal>
  );
}
