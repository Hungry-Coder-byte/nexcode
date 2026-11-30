import { File, Folder } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { cn } from '@/lib/utils';

/** The `@query` being typed right before the caret, if any. */
export function activeMention(
  text: string,
  caret: number,
): { start: number; query: string } | undefined {
  const m = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!m) return undefined;
  const query = m[1] ?? '';
  return { start: caret - query.length - 1, query };
}

/**
 * @-mention autocomplete for the composer. Returns the popup element and a keydown handler the
 * textarea calls first; the handler returns true when it consumed the key.
 */
export function useMentionPicker(opts: {
  cwd: string;
  text: string;
  setText: (t: string) => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
}) {
  const { cwd, text, setText, textarea } = opts;
  const [caret, setCaret] = useState(0);
  const [results, setResults] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | undefined>();
  const mention = activeMention(text, caret);
  const open = Boolean(mention && dismissedAt !== mention.start && results.length > 0);
  const listRef = useRef<HTMLUListElement>(null);

  const query = mention?.query;
  useEffect(() => {
    if (query === undefined) {
      setResults([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void window.nexcode.files.search(cwd, query).then(
        (r) => {
          if (!live) return;
          setResults(r.slice(0, 12));
          setActive(0);
        },
        () => live && setResults([]),
      );
    }, 60);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [cwd, query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${String(active)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const trackCaret = (): void => setCaret(textarea.current?.selectionStart ?? 0);

  const pick = (p: string): void => {
    if (!mention) return;
    const insert = `@${p}${p.endsWith('/') ? '' : ' '}`;
    const next = text.slice(0, mention.start) + insert + text.slice(caret);
    const pos = mention.start + insert.length;
    setText(next);
    setCaret(pos);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(pos, pos);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !mention) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + d + results.length) % results.length);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const choice = results[active];
      if (choice) pick(choice);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setDismissedAt(mention.start);
      return true;
    }
    return false;
  };

  const popup = open ? (
    <ul
      ref={listRef}
      id="mention-list"
      role="listbox"
      aria-label="Files and folders"
      className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-full max-w-md overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 shadow-lg"
    >
      {results.map((p, i) => {
        const dir = p.endsWith('/');
        const trimmed = dir ? p.slice(0, -1) : p;
        const name = trimmed.split('/').pop() ?? trimmed;
        const parent = trimmed.slice(0, trimmed.length - name.length);
        return (
          <li
            key={p}
            id={`mention-${String(i)}`}
            data-index={i}
            role="option"
            aria-selected={i === active}
            className={cn(
              'flex cursor-default items-center gap-2 rounded px-2 py-1 text-[13px]',
              i === active ? 'bg-[var(--bg-muted)]' : 'hover:bg-[var(--bg-muted)]',
            )}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(p);
            }}
          >
            {dir ? (
              <Folder size={13} className="shrink-0 text-sky-500" />
            ) : (
              <File size={13} className="shrink-0 text-[var(--fg-muted)]" />
            )}
            <span className="shrink-0 font-medium">
              {name}
              {dir ? '/' : ''}
            </span>
            <span className="min-w-0 truncate text-xs text-[var(--fg-muted)]">{parent}</span>
          </li>
        );
      })}
    </ul>
  ) : null;

  return {
    popup,
    onKeyDown,
    trackCaret,
    ariaProps: {
      'aria-autocomplete': 'list' as const,
      'aria-controls': open ? 'mention-list' : undefined,
      'aria-activedescendant': open ? `mention-${String(active)}` : undefined,
    },
  };
}
