import { DiffEditor, Editor } from '@monaco-editor/react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleDot,
  File,
  FileDiff,
  Folder,
  FolderTree,
  ListTodo,
  RefreshCw,
  RotateCcw,
  SquareTerminal,
  Gauge,
  CheckCircle2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ChangedFile, DirEntry } from '../../../shared/ipc';
import { CommitBar } from '@/components/CommitDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { languageFor } from '@/lib/monaco';
import { guard, useStore, type SessionState } from '@/lib/store';
import { estimateSessionsCost, useSessionCost } from '@/lib/cost';
import { cn, formatTokens } from '@/lib/utils';
import { costOf, formatUsd, modelKey, PRICES_CHECKED, priceFor } from '@nexcode/shared';

function useDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains('dark')),
    );
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/* ---------------------------------- Diff ---------------------------------- */

function DiffPanel({ s }: { s: SessionState }) {
  const [files, setFiles] = useState<ChangedFile[]>([]);
  const [selected, setSelected] = useState<string | undefined>();
  const dark = useDark();
  const load = useCallback(async () => {
    const list = (await guard(window.nexcode.files.changed(s.id))) ?? [];
    setFiles(list);
    setSelected((cur) =>
      cur && list.some((f) => f.absPath === cur)
        ? cur
        : (list.find((f) => !f.reviewed)?.absPath ?? list[0]?.absPath),
    );
  }, [s.id]);
  useEffect(() => {
    void load();
  }, [load, s.fileVersion]);
  const file = files.find((f) => f.absPath === selected);

  if (files.length === 0)
    return (
      <p className="p-4 text-sm text-[var(--fg-muted)]">
        No file changes in this session yet. Edits made by the agent appear here for review.
      </p>
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CommitBar s={s} files={files} onCommitted={() => void load()} />
      <ul
        className="max-h-44 shrink-0 overflow-y-auto border-b border-[var(--border)] p-1"
        aria-label="Changed files"
      >
        {files.map((f) => (
          <li
            key={f.absPath}
            className={cn(
              'group flex items-center gap-1.5 rounded px-2 py-1 text-xs',
              f.absPath === selected && 'bg-[var(--bg-muted)]',
            )}
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              onClick={() => setSelected(f.absPath)}
            >
              <FileDiff size={12} className="shrink-0" />
              <span className={cn('truncate font-mono', f.reviewed && 'text-[var(--fg-muted)]')}>
                {f.path}
              </span>
              {!f.existedBefore && <Badge tone="green">new</Badge>}
              {!f.existsNow && <Badge tone="red">deleted</Badge>}
              {f.reviewed && <Badge>accepted</Badge>}
            </button>
            <Button
              size="sm"
              variant="ghost"
              title="Accept (mark as reviewed)"
              aria-label={`Accept changes to ${f.path}`}
              disabled={f.reviewed}
              onClick={() => void guard(window.nexcode.files.accept(s.id, f.absPath)).then(load)}
            >
              <Check size={12} /> Accept
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title="Revert this file to how it was before the session changed it"
              aria-label={`Revert ${f.path}`}
              disabled={s.running}
              onClick={() =>
                void guard(window.nexcode.files.revert(s.id, f.absPath)).then(async () => {
                  toast.success(`Reverted ${f.path}`);
                  await load();
                })
              }
            >
              <RotateCcw size={12} /> Revert
            </Button>
          </li>
        ))}
      </ul>
      <div className="min-h-0 flex-1">
        {file &&
          (file.binary ? (
            <p className="p-4 text-sm text-[var(--fg-muted)]">Binary file — no text diff.</p>
          ) : (
            <DiffEditor
              key={file.absPath}
              original={file.before}
              modified={file.after}
              language={languageFor(file.path)}
              theme={dark ? 'vs-dark' : 'vs'}
              options={{
                readOnly: true,
                renderSideBySide: false,
                minimap: { enabled: false },
                fontSize: 12,
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          ))}
      </div>
    </div>
  );
}

/* ---------------------------------- Files --------------------------------- */

function TreeNode({
  cwd,
  entry,
  depth,
  onOpen,
  selected,
}: {
  cwd: string;
  entry: DirEntry;
  depth: number;
  onOpen: (p: string) => void;
  selected?: string;
}) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<DirEntry[] | undefined>();
  const toggle = async (): Promise<void> => {
    if (entry.type === 'file') return onOpen(entry.path);
    if (!children) setChildren((await guard(window.nexcode.files.list(cwd, entry.path))) ?? []);
    setOpen(!open);
  };
  return (
    <li>
      <button
        type="button"
        onClick={() => void toggle()}
        className={cn(
          'flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-xs hover:bg-[var(--bg-muted)]',
          selected === entry.path && 'bg-[var(--bg-muted)]',
        )}
        style={{ paddingLeft: `${String(4 + depth * 12)}px` }}
        aria-expanded={entry.type === 'dir' ? open : undefined}
      >
        {entry.type === 'dir' ? (
          open ? (
            <ChevronDown size={11} />
          ) : (
            <ChevronRight size={11} />
          )
        ) : (
          <span className="w-[11px]" />
        )}
        {entry.type === 'dir' ? (
          <Folder size={12} className="text-sky-500" />
        ) : (
          <File size={12} className="text-[var(--fg-muted)]" />
        )}
        <span className="truncate">{entry.name}</span>
      </button>
      {open && children && (
        <ul>
          {children.map((c) => (
            <TreeNode
              key={c.path}
              cwd={cwd}
              entry={c}
              depth={depth + 1}
              onOpen={onOpen}
              {...(selected ? { selected } : {})}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function FilesPanel({ s }: { s: SessionState }) {
  const [root, setRoot] = useState<DirEntry[]>([]);
  const [path, setPath] = useState<string | undefined>();
  const [file, setFile] = useState<
    { content: string; binary: boolean; size: number } | undefined
  >();
  const dark = useDark();
  const load = useCallback(
    async () => setRoot((await guard(window.nexcode.files.list(s.cwd, '.'))) ?? []),
    [s.cwd],
  );
  useEffect(() => {
    void load();
  }, [load, s.fileVersion]);
  useEffect(() => {
    if (path) void guard(window.nexcode.files.read(s.cwd, path)).then(setFile);
  }, [path, s.cwd, s.fileVersion]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-2 py-1">
        <span className="truncate text-xs text-[var(--fg-muted)]">{s.cwd}</span>
        <Button
          size="iconSm"
          variant="ghost"
          aria-label="Refresh files"
          onClick={() => void load()}
        >
          <RefreshCw size={12} />
        </Button>
      </div>
      <ul
        className="max-h-[40%] shrink-0 overflow-y-auto border-b border-[var(--border)] p-1"
        aria-label="Project files"
      >
        {root.map((e) => (
          <TreeNode
            key={e.path}
            cwd={s.cwd}
            entry={e}
            depth={0}
            onOpen={setPath}
            {...(path ? { selected: path } : {})}
          />
        ))}
      </ul>
      <div className="min-h-0 flex-1">
        {path && file ? (
          file.binary ? (
            <p className="p-4 text-sm text-[var(--fg-muted)]">
              {path} is binary or too large to preview ({String(file.size)} bytes).
            </p>
          ) : (
            <Editor
              path={path}
              value={file.content}
              language={languageFor(path)}
              theme={dark ? 'vs-dark' : 'vs'}
              options={{
                readOnly: true,
                minimap: { enabled: false },
                fontSize: 12,
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          )
        ) : (
          <p className="p-4 text-sm text-[var(--fg-muted)]">Select a file to preview it.</p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------- Terminal -------------------------------- */

function xtermTheme(dark: boolean) {
  return dark
    ? {
        background: '#0b0d12',
        foreground: '#e6e8ee',
        cursor: '#06b6d4',
        selectionBackground: '#334155',
      }
    : {
        background: '#ffffff',
        foreground: '#0f172a',
        cursor: '#4f46e5',
        selectionBackground: '#cbd5e1',
      };
}

function AgentOutput({ s }: { s: SessionState }) {
  const el = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const written = useRef(0);
  const dark = useDark();
  useEffect(() => {
    if (!el.current) return;
    const t = new Terminal({
      disableStdin: true,
      convertEol: true,
      fontSize: 12,
      fontFamily: 'ui-monospace, Menlo, monospace',
      theme: xtermTheme(dark),
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el.current);
    fit.fit();
    term.current = t;
    written.current = 0;
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      t.dispose();
    };
  }, [s.id, dark]);
  useEffect(() => {
    const t = term.current;
    if (!t) return;
    if (s.agentLog.length < written.current) {
      t.clear();
      written.current = 0;
    }
    t.write(s.agentLog.slice(written.current));
    written.current = s.agentLog.length;
  }, [s.agentLog, s.id, dark]);
  return (
    <div className="relative h-full">
      {!s.agentLog && (
        <p className="absolute inset-x-0 top-0 z-10 p-3 text-xs text-[var(--fg-muted)]">
          Output of commands the agent runs appears here.
        </p>
      )}
      <div ref={el} className="h-full p-1" />
    </div>
  );
}

function UserShell({ cwd }: { cwd: string }) {
  const el = useRef<HTMLDivElement>(null);
  const dark = useDark();
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    if (!el.current) return;
    const t = new Terminal({
      fontSize: 12,
      fontFamily: 'ui-monospace, Menlo, monospace',
      cursorBlink: true,
      theme: xtermTheme(dark),
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(el.current);
    fit.fit();
    let id: string | undefined;
    let disposed = false;
    const offData = window.nexcode.terminal.onData((tid, data) => tid === id && t.write(data));
    const offExit = window.nexcode.terminal.onExit(
      (tid, code) => tid === id && t.write(`\r\n[process exited with code ${String(code)}]\r\n`),
    );
    window.nexcode.terminal
      .create(cwd, t.cols, t.rows)
      .then((tid) => {
        if (disposed) void window.nexcode.terminal.kill(tid);
        else id = tid;
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    const input = t.onData((d) => id && window.nexcode.terminal.write(id, d));
    const ro = new ResizeObserver(() => {
      fit.fit();
      if (id) window.nexcode.terminal.resize(id, t.cols, t.rows);
    });
    ro.observe(el.current);
    return () => {
      disposed = true;
      ro.disconnect();
      input.dispose();
      offData();
      offExit();
      if (id) void window.nexcode.terminal.kill(id);
      t.dispose();
    };
  }, [cwd, dark]);
  return error ? (
    <p className="p-3 text-xs text-red-600">{error}</p>
  ) : (
    <div ref={el} className="h-full p-1" />
  );
}

function TerminalPanel({ s }: { s: SessionState }) {
  const [tab, setTab] = useState<'agent' | 'shell'>('agent');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="flex gap-1 border-b border-[var(--border)] px-2 py-1"
        role="tablist"
        aria-label="Terminal views"
      >
        {(['agent', 'shell'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              'rounded px-2 py-0.5 text-xs',
              tab === t ? 'bg-[var(--bg-muted)] font-medium' : 'text-[var(--fg-muted)]',
            )}
          >
            {t === 'agent' ? 'Agent output' : 'Shell'}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'agent' ? <AgentOutput s={s} /> : <UserShell cwd={s.cwd} />}
      </div>
    </div>
  );
}

/* ---------------------------------- Todos --------------------------------- */

function TodosPanel({ s }: { s: SessionState }) {
  if (s.todos.length === 0)
    return (
      <p className="p-4 text-sm text-[var(--fg-muted)]">
        The agent’s task list for multi-step work shows up here.
      </p>
    );
  const done = s.todos.filter((t) => t.status === 'completed').length;
  return (
    <div className="p-3">
      <div className="mb-2 text-xs text-[var(--fg-muted)]">
        {String(done)} of {String(s.todos.length)} completed
      </div>
      <ul className="space-y-1.5">
        {s.todos.map((t) => (
          <li key={t.id} className="flex items-start gap-2 text-sm">
            {t.status === 'completed' ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-500" />
            ) : t.status === 'in_progress' ? (
              <CircleDot size={15} className="mt-0.5 shrink-0 text-amber-500" />
            ) : (
              <CircleDashed size={15} className="mt-0.5 shrink-0 text-[var(--fg-muted)]" />
            )}
            <span className={cn(t.status === 'completed' && 'text-[var(--fg-muted)] line-through')}>
              {t.content}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------------------------- Usage --------------------------------- */

function UsagePanel({ s }: { s: SessionState }) {
  const sessions = useStore((st) => st.sessions);
  const overrides = useStore((st) => st.settings?.pricing);
  const cost = useSessionCost(s);
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const allCost = estimateSessionsCost(sessions, overrides);
  const monthCost = estimateSessionsCost(
    sessions.filter((x) => x.updatedAt >= monthStart),
    overrides,
  );
  const usd = (c: { usd: number; unpriced: string[] }) =>
    `${formatUsd(c.usd)}${c.unpriced.length ? '+' : ''}`;
  const perMessage = s.messages.filter((m) => m.usage);
  const all = sessions.reduce(
    (a, x) => ({
      input: a.input + (x.usage?.inputTokens ?? 0) + (x.usage?.cacheReadTokens ?? 0),
      output: a.output + (x.usage?.outputTokens ?? 0),
      cached: a.cached + (x.usage?.cacheReadTokens ?? 0),
    }),
    { input: 0, output: 0, cached: 0 },
  );
  const Row = ({ label, value }: { label: string; value: number }) => (
    <div className="flex justify-between py-0.5 text-sm">
      <span className="text-[var(--fg-muted)]">{label}</span>
      <span className="font-mono">{value.toLocaleString()}</span>
    </div>
  );
  return (
    <div className="space-y-4 overflow-y-auto p-3">
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
          This session · {s.model.id}
        </h3>
        <Row label="Input tokens" value={s.usage.inputTokens} />
        <Row label="Cache read tokens" value={s.usage.cacheReadTokens} />
        <Row label="Cache write tokens" value={s.usage.cacheWriteTokens} />
        <Row label="Output tokens" value={s.usage.outputTokens} />
        <div className="flex justify-between py-0.5 text-sm font-medium">
          <span>Estimated cost</span>
          <span className="font-mono">{usd(cost)}</span>
        </div>
        {cost.unpriced.length > 0 && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400">
            No price for {cost.unpriced.join(', ')}. Add one under <code>pricing</code> in
            settings.json to include it.
          </p>
        )}
        <div
          className="mt-2 h-1.5 overflow-hidden rounded bg-[var(--bg-muted)]"
          title="Last request input vs. context window"
        >
          <div
            className="h-full bg-[var(--color-brand-500)]"
            style={{
              width: `${String(Math.min(100, (((s.lastUsage?.inputTokens ?? 0) + (s.lastUsage?.cacheReadTokens ?? 0)) / s.model.contextWindow) * 100))}%`,
            }}
          />
        </div>
        <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
          Last request:{' '}
          {formatTokens((s.lastUsage?.inputTokens ?? 0) + (s.lastUsage?.cacheReadTokens ?? 0))} of{' '}
          {formatTokens(s.model.contextWindow)} context
        </p>
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
          Per response
        </h3>
        {perMessage.length === 0 && (
          <p className="text-xs text-[var(--fg-muted)]">No responses yet.</p>
        )}
        <ol className="space-y-0.5">
          {perMessage.slice(-50).map((m, i) => (
            <li key={m.id} className="flex justify-between font-mono text-[11px]">
              <span className="text-[var(--fg-muted)]">
                #{String(perMessage.length - Math.min(50, perMessage.length) + i + 1)}
              </span>
              <span>
                {formatTokens((m.usage?.inputTokens ?? 0) + (m.usage?.cacheReadTokens ?? 0))} in ·{' '}
                {formatTokens(m.usage?.outputTokens ?? 0)} out
                {(() => {
                  const price = m.usage
                    ? priceFor(m.model ?? modelKey(s.model.providerId, s.model.id), overrides)
                    : undefined;
                  return price && m.usage ? ` · ${formatUsd(costOf(m.usage, price))}` : '';
                })()}
              </span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
          All sessions ({String(sessions.length)})
        </h3>
        <Row label="Input tokens" value={all.input} />
        <Row label="of which cached" value={all.cached} />
        <Row label="Output tokens" value={all.output} />
        <div className="flex justify-between py-0.5 text-sm">
          <span className="text-[var(--fg-muted)]">Estimated cost</span>
          <span className="font-mono">≈ {usd(allCost)}</span>
        </div>
        <div className="flex justify-between py-0.5 text-sm">
          <span className="text-[var(--fg-muted)]">Sessions active this month</span>
          <span className="font-mono">≈ {usd(monthCost)}</span>
        </div>
        <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
          Counts come from each provider’s usage data. Costs use list prices checked{' '}
          {PRICES_CHECKED} (override them under <code>pricing</code> in settings.json); totals
          across sessions price each session at its current model. Local models are free.
        </p>
      </section>
    </div>
  );
}

export function RightPanel({ s }: { s: SessionState }) {
  const [tab, setTab] = useState('diff');
  return (
    <aside
      aria-label="Session details"
      className="flex h-full w-[min(44vw,620px)] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--bg)]"
    >
      <Tabs
        value={tab}
        onValueChange={setTab}
        activationMode="manual"
        className="flex h-full min-h-0 flex-col"
      >
        <TabsList className="titlebar-drag h-11">
          <TabsTrigger value="diff">
            <FileDiff size={13} /> Diff
          </TabsTrigger>
          <TabsTrigger value="files">
            <FolderTree size={13} /> Files
          </TabsTrigger>
          <TabsTrigger value="terminal">
            <SquareTerminal size={13} /> Terminal
          </TabsTrigger>
          <TabsTrigger value="todos">
            <ListTodo size={13} /> Todos
            {s.todos.length
              ? ` (${String(s.todos.filter((t) => t.status !== 'completed').length)})`
              : ''}
          </TabsTrigger>
          <TabsTrigger value="usage">
            <Gauge size={13} /> Usage
          </TabsTrigger>
        </TabsList>
        <TabsContent value="diff" className="min-h-0">
          <DiffPanel s={s} />
        </TabsContent>
        <TabsContent value="files" className="min-h-0">
          <FilesPanel s={s} />
        </TabsContent>
        <TabsContent value="terminal" className="min-h-0" forceMount hidden={tab !== 'terminal'}>
          <TerminalPanel s={s} />
        </TabsContent>
        <TabsContent value="todos" className="min-h-0 overflow-y-auto">
          <TodosPanel s={s} />
        </TabsContent>
        <TabsContent value="usage" className="min-h-0 overflow-y-auto">
          <UsagePanel s={s} />
        </TabsContent>
      </Tabs>
    </aside>
  );
}
