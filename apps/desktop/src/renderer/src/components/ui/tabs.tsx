import * as T from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = T.Root;
export const TabsContent = ({ className, ...p }: T.TabsContentProps) => (
  <T.Content className={cn('min-h-0 flex-1 outline-none', className)} {...p} />
);
export const TabsList = ({ className, ...p }: T.TabsListProps) => (
  <T.List
    className={cn(
      'flex shrink-0 items-center gap-0.5 border-b border-[var(--border)] px-2',
      className,
    )}
    {...p}
  />
);
export const TabsTrigger = ({ className, ...p }: T.TabsTriggerProps) => (
  <T.Trigger
    className={cn(
      'relative flex h-9 items-center gap-1.5 px-2.5 text-xs font-medium text-[var(--fg-muted)] data-[state=active]:text-[var(--fg)] data-[state=active]:after:absolute data-[state=active]:after:inset-x-1 data-[state=active]:after:-bottom-px data-[state=active]:after:h-0.5 data-[state=active]:after:bg-[var(--color-brand-500)]',
      className,
    )}
    {...p}
  />
);
