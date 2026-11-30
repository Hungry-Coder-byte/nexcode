import { SquareSlash } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import type { CustomCommand } from '@nexcode/shared';
import { cn } from '@/lib/utils';

/**
 * Picker for custom slash commands (.nexcode/commands/*.md): opens while the message is just
 * "/" plus part of a name. Returns the commands (for expanding on send), the popup and a keydown
 * handler the textarea calls first.
 */
export function useCommandPicker(opts: {
  cwd: string;
  text: string;
  setText: (t: string) => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
}) {
  const { cwd, text, setText, textarea } = opts;
  const [commands, setCommands] = useState<CustomCommand[]>([]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | undefined>();

  useEffect(() => {
    let live = true;
    const load = (): void =>
      void window.nexcode.commands.list(cwd).then(
        (c) => live && setCommands(c),
        () => undefined,
      );
    load();
    // Pick up new or edited command files when the window regains focus.
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [cwd]);

  const m = /^\/([a-z0-9_-]*)$/i.exec(text);
  const query = m?.[1]?.toLowerCase();
  const results =
    query === undefined ? [] : commands.filter((c) => c.name.startsWith(query)).slice(0, 12);
  const open = results.length > 0 && dismissed !== text;

  useEffect(() => setActive(0), [query]);

  const pick = (c: CustomCommand): void => {
    const next = `/${c.name} `;
    setText(next);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(next.length, next.length);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + d + results.length) % results.length);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const c = results[active];
      if (c) pick(c);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(text);
      return true;
    }
    return false;
  };

  const popup = open ? (
    <ul
      id="command-list"
      role="listbox"
      aria-label="Custom commands"
      className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-full max-w-md overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 shadow-lg"
    >
      {results.map((c, i) => (
        <li
          key={c.name}
          id={`command-${String(i)}`}
          role="option"
          aria-selected={i === active}
          className={cn(
            'flex cursor-default items-center gap-2 rounded px-2 py-1 text-[13px]',
            i === active ? 'bg-[var(--bg-muted)]' : 'hover:bg-[var(--bg-muted)]',
          )}
          onMouseEnter={() => setActive(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            pick(c);
          }}
        >
          <SquareSlash size={13} className="shrink-0 text-[var(--fg-muted)]" />
          <span className="shrink-0 font-medium">/{c.name}</span>
          <span className="min-w-0 truncate text-xs text-[var(--fg-muted)]">{c.description}</span>
          {c.source === 'global' && (
            <span className="ml-auto shrink-0 text-[10px] text-[var(--fg-muted)]">global</span>
          )}
        </li>
      ))}
    </ul>
  ) : null;

  return {
    commands,
    popup,
    onKeyDown,
    ariaProps: open
      ? { 'aria-controls': 'command-list', 'aria-activedescendant': `command-${String(active)}` }
      : {},
  };
}
