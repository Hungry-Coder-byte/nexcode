import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  ImagePlus,
  ListChecks,
  Loader2,
  PanelRight,
  RotateCcw,
  Square,
  SquareSlash,
  Wrench,
  X,
} from 'lucide-react';
import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ToolDisplay } from '@nexcode/core';
import type {
  ContentPart,
  ImageMediaType,
  Message,
  ModelInfo,
  PermissionMode,
  ProviderId,
} from '@nexcode/shared';
import { expandCommand, formatUsd, parseSlash, PRICES_CHECKED } from '@nexcode/shared';
import {
  send,
  setMode,
  setModel,
  setState,
  stop,
  undoTurn,
  useStore,
  type SessionState,
  type ToolResultState,
} from '@/lib/store';
import { cn, formatTokens } from '@/lib/utils';
import { useSessionCost } from '@/lib/cost';
import { Markdown } from './Markdown';
import { turnFiles } from '../../../shared/preview';
import { TurnPreviews } from './TurnPreviews';
import { useCommandPicker } from './CommandPicker';
import { useMentionPicker } from './MentionPicker';
import { SidebarToggle } from './Sidebar';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './ui/dropdown';

export function DiffView({ diff, max = 400 }: { diff: string; max?: number }) {
  const lines = diff
    .split('\n')
    .filter(
      (l) =>
        !l.startsWith('====') && !l.startsWith('Index:') && l !== '\\ No newline at end of file',
    );
  return (
    <pre className="max-h-80 overflow-auto bg-[var(--bg-subtle)] p-2 font-mono text-[11.5px] leading-snug">
      {lines.slice(0, max).map((l, i) => (
        <div
          key={i}
          className={cn(
            l.startsWith('+') &&
              !l.startsWith('+++') &&
              'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
            l.startsWith('-') &&
              !l.startsWith('---') &&
              'bg-red-500/10 text-red-700 dark:text-red-300',
            l.startsWith('@@') && 'text-cyan-600 dark:text-cyan-400',
            (l.startsWith('+++') || l.startsWith('---')) && 'font-semibold',
          )}
        >
          {l || ' '}
        </div>
      ))}
      {lines.length > max && (
        <div className="text-[var(--fg-muted)]">… {String(lines.length - max)} more lines</div>
      )}
    </pre>
  );
}

function ToolCard({
  name,
  description,
  input,
  result,
  output,
  running,
}: {
  name: string;
  description: string;
  input: Record<string, unknown>;
  result?: ToolResultState | undefined;
  output?: string | undefined;
  running: boolean;
}) {
  const display: ToolDisplay | undefined = result?.display;
  const [open, setOpen] = useState(false);
  const status = running && !result ? 'running' : result?.isError ? 'error' : 'ok';
  return (
    <div className="my-1.5 overflow-hidden rounded-lg border border-[var(--border)]">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-[var(--bg-subtle)]"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {status === 'running' ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-amber-500" />
        ) : status === 'error' ? (
          <X size={13} className="shrink-0 text-red-500" />
        ) : (
          <Check size={13} className="shrink-0 text-emerald-500" />
        )}
        <Wrench size={12} className="shrink-0 text-[var(--fg-muted)]" />
        <span className="min-w-0 flex-1 truncate">{description}</span>
        {display?.kind === 'diff' && (
          <span className="shrink-0 font-mono text-[11px]">
            <span className="text-emerald-700 dark:text-emerald-400">
              +{String(display.additions)}
            </span>{' '}
            <span className="text-red-600">-{String(display.deletions)}</span>
          </span>
        )}
        {result && result.durationMs > 0 && (
          <span className="shrink-0 text-[10px] text-[var(--fg-muted)]">
            {(result.durationMs / 1000).toFixed(1)}s
          </span>
        )}
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {display?.kind === 'diff' && !open && <DiffView diff={display.diff} max={24} />}
      {result?.checks && <ChecksStrip checks={result.checks} />}
      {open && (
        <div className="border-t border-[var(--border)] text-xs">
          <div className="px-2.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
            {name} input
          </div>
          <pre className="max-h-48 overflow-auto px-2.5 py-1 font-mono text-[11.5px]">
            {JSON.stringify(input, null, 2)}
          </pre>
          {display?.kind === 'diff' ? (
            <DiffView diff={display.diff} />
          ) : (
            (result ?? output) && (
              <>
                <div className="px-2.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--fg-muted)]">
                  {result ? 'Result' : 'Output'}
                </div>
                <pre
                  className={cn(
                    'max-h-72 overflow-auto whitespace-pre-wrap px-2.5 py-1 pb-2 font-mono text-[11.5px]',
                    result?.isError && 'text-red-600 dark:text-red-400',
                  )}
                >
                  {result?.content ?? output}
                </pre>
              </>
            )
          )}
        </div>
      )}
      {running && !result && output && !open && (
        <pre className="max-h-32 overflow-hidden whitespace-pre-wrap border-t border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-1 font-mono text-[11px] text-[var(--fg-muted)]">
          {output.split('\n').slice(-8).join('\n')}
        </pre>
      )}
    </div>
  );
}

/** Files and folders attached to a user message with @-mentions. */
function MentionChips({ parts }: { parts: ContentPart[] }) {
  const paths = parts.flatMap((p) => (p.type === 'text' && p.attachment ? [p.attachment] : []));
  if (!paths.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1" aria-label="Attached files">
      {paths.map((p) => (
        <span
          key={p}
          title={`${p} was attached to this message`}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]"
        >
          {p.startsWith('command ') ? (
            <SquareSlash size={11} />
          ) : p.endsWith('/') ? (
            <Folder size={11} />
          ) : (
            <FileText size={11} />
          )}
          <span className="truncate">{p}</span>
        </span>
      ))}
    </div>
  );
}

/** Result of the project checks (type checker, linters) that ran after an edit. */
function ChecksStrip({ checks }: { checks: { report: string; problems: number } }) {
  const ok = checks.problems === 0 && !checks.report.includes('could not check');
  return (
    <details
      className={cn(
        'border-t border-[var(--border)] px-2.5 py-1 text-[11px]',
        ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400',
      )}
    >
      <summary className="cursor-default select-none">
        {ok
          ? 'Checks passed'
          : checks.problems
            ? `Checks found ${String(checks.problems)} ${checks.problems === 1 ? 'problem' : 'problems'} in the edited files`
            : 'Checks reported problems'}
      </summary>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap py-1 font-mono text-[11px] text-[var(--fg)]">
        {checks.report}
      </pre>
    </details>
  );
}

const MessageRow = memo(function MessageRow({
  m,
  s,
  canUndo,
}: {
  m: Message;
  s: SessionState;
  canUndo: boolean;
}) {
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    if (m.content.some((p) => p.type === 'tool_result')) return null;
    return (
      <div className="msg-row group flex justify-end py-2">
        <div className="max-w-[85%]">
          <div
            className={cn(
              'rounded-2xl rounded-br-sm px-3.5 py-2',
              m.isSummary
                ? 'border border-dashed border-[var(--border)] text-[var(--fg-muted)]'
                : 'bg-[var(--bg-muted)]',
            )}
          >
            {m.isSummary && (
              <div className="mb-1 text-[10px] font-semibold uppercase">
                Summary of earlier conversation
              </div>
            )}
            {m.content.map((p, i) =>
              p.type === 'text' && p.attachment ? null : p.type === 'text' ? (
                <div key={i} className="whitespace-pre-wrap">
                  {m.isSummary ? <Markdown text={p.text} /> : p.text}
                </div>
              ) : p.type === 'image' ? (
                <img
                  key={i}
                  src={`data:${p.mediaType};base64,${p.data}`}
                  alt="Attached"
                  className="mt-1 max-h-48 rounded"
                />
              ) : null,
            )}
            <MentionChips parts={m.content} />
          </div>
          {canUndo && !m.isSummary && (
            <div className="mt-0.5 flex justify-end opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-muted)]"
                onClick={() => void undoTurn(s.id, m.id)}
                title="Undo this turn and everything after it (restores files)"
              >
                <RotateCcw size={11} /> Undo turn
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="msg-row py-1.5">
      {m.content.map((p, i) => {
        if (p.type === 'text') return p.text.trim() ? <Markdown key={i} text={p.text} /> : null;
        if (p.type === 'tool_call')
          return (
            <ToolCard
              key={p.id}
              name={p.name}
              description={s.descriptions[p.id] ?? p.name}
              input={p.input}
              result={s.results[p.id]}
              output={s.toolOutput[p.id]}
              running={s.running}
            />
          );
        return null;
      })}
      {m.usage && (
        <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">
          {formatTokens(m.usage.inputTokens + m.usage.cacheReadTokens)} in ·{' '}
          {formatTokens(m.usage.outputTokens)} out
          {m.usage.cacheReadTokens ? ` · ${formatTokens(m.usage.cacheReadTokens)} cached` : ''}
        </div>
      )}
    </div>
  );
});

function ModelPicker({ s }: { s: SessionState }) {
  const providers = useStore((st) => st.providers);
  const [models, setModels] = useState<Partial<Record<ProviderId, ModelInfo[] | string>>>({});
  const load = (id: ProviderId): void => {
    if (models[id] && models[id] !== 'loading' && typeof models[id] !== 'string') return;
    setModels((m) => ({ ...m, [id]: 'loading' }));
    window.nexcode.providers
      .listModels(id)
      .then((list) => setModels((m) => ({ ...m, [id]: list })))
      .catch((err: unknown) =>
        setModels((m) => ({
          ...m,
          [id]: err instanceof Error ? err.message.replace(/^.*Error: /, '') : 'Failed to load',
        })),
      );
  };
  const current = providers.find((p) => p.id === s.model.providerId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="min-w-[4.5rem] shrink"
          aria-label="Choose model"
          title={`${current?.displayName ?? s.model.providerId} · ${s.model.id}`}
          disabled={s.running}
        >
          <span className="min-w-0 max-w-56 truncate">
            {current?.displayName ?? s.model.providerId} · {s.model.id}
          </span>
          <ChevronDown size={12} className="shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top">
        <DropdownMenuLabel>Provider</DropdownMenuLabel>
        {providers.map((p) =>
          p.status !== 'available' ? (
            <DropdownMenuItem key={p.id} disabled>
              {p.displayName}
              <Badge className="ml-auto">Coming soon</Badge>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuSub key={p.id} onOpenChange={(o) => o && load(p.id)}>
              <DropdownMenuSubTrigger>
                {p.displayName}
                {p.requiresApiKey && !p.keyStored && (
                  <span className="ml-auto text-[10px] text-amber-700 dark:text-amber-400">
                    no key
                  </span>
                )}
                <ChevronRight
                  size={12}
                  className={p.requiresApiKey && !p.keyStored ? '' : 'ml-auto'}
                />
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {models[p.id] === 'loading' || models[p.id] === undefined ? (
                  <DropdownMenuItem disabled>
                    <Loader2 size={12} className="animate-spin" /> Loading…
                  </DropdownMenuItem>
                ) : typeof models[p.id] === 'string' ? (
                  <>
                    <DropdownMenuItem disabled className="max-w-72 whitespace-normal text-red-600">
                      {models[p.id] as string}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setState({ settingsOpen: true, settingsTab: 'providers' })}
                    >
                      Configure in Settings…
                    </DropdownMenuItem>
                  </>
                ) : (
                  (models[p.id] as ModelInfo[]).map((m) => (
                    <DropdownMenuItem key={m.id} onSelect={() => void setModel(s.id, p.id, m.id)}>
                      <span className="truncate">{m.displayName ?? m.id}</span>
                      {m.supportsVision && <Badge tone="brand">vision</Badge>}
                      <span className="ml-auto pl-3 text-[10px] text-[var(--fg-muted)]">
                        {String(Math.round(m.contextWindow / 1000))}k
                      </span>
                      {m.id === s.model.id && p.id === s.model.providerId && <Check size={12} />}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * After the agent answers in plan mode: approve the plan by leaving plan mode and asking it to
 * carry the plan out, either asking before each change or editing files freely.
 */
function PlanActions({ s }: { s: SessionState }) {
  const last = s.messages.at(-1);
  if (s.running || s.mode !== 'plan' || last?.role !== 'assistant') return null;
  if (!last.content.some((p) => p.type === 'text' && p.text.trim())) return null;
  const implement = (mode: PermissionMode): void =>
    void setMode(s.id, mode).then(() =>
      send(s.id, [{ type: 'text', text: 'The plan looks good. Go ahead and implement it.' }]),
    );
  return (
    <div
      role="group"
      aria-label="Plan actions"
      className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/5 px-3 py-2"
    >
      <ListChecks size={14} className="text-sky-600 dark:text-sky-400" />
      <span className="mr-auto text-xs text-[var(--fg-muted)]">
        Happy with this plan? Nexcode leaves plan mode and starts making the changes.
      </span>
      <Button size="sm" variant="outline" onClick={() => implement('ask')}>
        Implement, ask first
      </Button>
      <Button size="sm" onClick={() => implement('auto-edit')}>
        Implement with auto-edit
      </Button>
    </div>
  );
}

const MODES: { id: PermissionMode; label: string; short: string; hint: string }[] = [
  {
    id: 'plan',
    label: 'Plan',
    short: 'Plan',
    hint: 'Read-only: investigate and propose a plan, change nothing',
  },
  { id: 'ask', label: 'Ask', short: 'Ask', hint: 'Ask before edits and commands' },
  {
    id: 'auto-edit',
    label: 'Auto-edit',
    short: 'Edit',
    hint: 'Edit files freely, ask before commands',
  },
  {
    id: 'full-auto',
    label: 'Full auto',
    short: 'Auto',
    hint: 'Run everything (dangerous commands still ask)',
  },
];

interface Attachment {
  mediaType: ImageMediaType;
  data: string;
}

/** Estimated session cost (and token totals when there is room) next to the send button. */
function SessionCost({ s }: { s: SessionState }) {
  const cost = useSessionCost(s);
  const tokens = `${formatTokens(s.usage.inputTokens + s.usage.cacheReadTokens)} in / ${formatTokens(s.usage.outputTokens)} out`;
  const unknown = cost.unpriced.length > 0;
  const title = [
    `Estimated cost of this session: ${formatUsd(cost.usd)}`,
    unknown
      ? `No price for ${cost.unpriced.join(', ')}; add one under "pricing" in settings.json.`
      : undefined,
    `Tokens: ${tokens} (input includes cached)`,
    `Prices checked ${PRICES_CHECKED}; local models are free.`,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <span
      className="hidden whitespace-nowrap text-[10px] tabular-nums text-[var(--fg-muted)] @sm:inline"
      title={title}
      aria-label={`Session cost ${unknown && cost.usd === 0 ? 'unknown' : formatUsd(cost.usd)}`}
    >
      {unknown && cost.usd === 0 ? '$ –' : `${formatUsd(cost.usd)}${unknown ? '+' : ''}`}
      <span className="hidden @md:inline"> · {tokens}</span>
    </span>
  );
}

function Composer({ s }: { s: SessionState }) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<Attachment[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const mentions = useMentionPicker({ cwd: s.cwd, text, setText, textarea: ref });
  const slash = useCommandPicker({ cwd: s.cwd, text, setText, textarea: ref });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(240, el.scrollHeight))}px`;
  }, [text]);

  useEffect(() => {
    const focus = (): void => ref.current?.focus();
    window.addEventListener('nexcode:focus-composer', focus);
    return () => window.removeEventListener('nexcode:focus-composer', focus);
  }, []);

  const addImage = (file: File): void => {
    const types: ImageMediaType[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
    if (!types.includes(file.type as ImageMediaType))
      return void toast.error('Only PNG, JPEG, GIF and WebP images are supported.');
    if (file.size > 5 * 1024 * 1024) return void toast.error('Images must be smaller than 5 MB.');
    if (!s.model.supportsVision)
      return void toast.error(`${s.model.id} does not accept images. Pick a vision model.`);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      setImages((xs) => [
        ...xs,
        { mediaType: file.type as ImageMediaType, data: result.slice(result.indexOf(',') + 1) },
      ]);
    };
    reader.readAsDataURL(file);
  };

  const submit = (): void => {
    const t = text.trim();
    if ((!t && images.length === 0) || s.running) return;
    // "/review src/a.ts": the typed text plus the command's expanded prompt for the model.
    const slashCmd = parseSlash(t);
    const custom = slashCmd && slash.commands.find((c) => c.name === slashCmd.name);
    const content: ContentPart[] = [
      ...images.map((i) => ({ type: 'image' as const, mediaType: i.mediaType, data: i.data })),
      ...(t ? [{ type: 'text' as const, text: t }] : []),
      ...(custom
        ? [
            {
              type: 'text' as const,
              text: expandCommand(custom, slashCmd.args),
              attachment: `command /${custom.name}`,
            },
          ]
        : []),
    ];
    setText('');
    setImages([]);
    void send(s.id, content);
  };

  return (
    <div className="bg-[var(--bg)] px-4 pb-4 pt-1">
      <div className="composer @container mx-auto max-w-3xl rounded-xl border border-[var(--border)] bg-[var(--bg)] shadow-sm transition-[box-shadow,background-color,border-color] duration-150 relative">
        {mentions.popup}
        {slash.popup}
        {images.length > 0 && (
          <div className="flex gap-2 px-3 pt-2">
            {images.map((img, i) => (
              <div key={i} className="relative">
                <img
                  src={`data:${img.mediaType};base64,${img.data}`}
                  alt={`Attachment ${String(i + 1)}`}
                  className="h-14 w-14 rounded object-cover"
                />
                <button
                  type="button"
                  aria-label="Remove image"
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-black/70 p-0.5 text-white"
                  onClick={() => setImages((xs) => xs.filter((_, j) => j !== i))}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={ref}
          aria-label="Message Nexcode"
          rows={1}
          value={text}
          placeholder={
            s.running
              ? 'Nexcode is working… (Esc to stop)'
              : 'Ask Nexcode to build, fix or explain something…'
          }
          className="composer-input block max-h-60 w-full resize-none border-0 bg-transparent px-3.5 pt-3 text-sm leading-relaxed outline-none ring-0 placeholder:text-[var(--fg-muted)]"
          {...mentions.ariaProps}
          {...slash.ariaProps}
          onChange={(e) => {
            setText(e.target.value);
            mentions.trackCaret();
          }}
          onSelect={mentions.trackCaret}
          onKeyDown={(e) => {
            if (mentions.onKeyDown(e) || slash.onKeyDown(e)) return;
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.items]
              .filter((i) => i.kind === 'file')
              .map((i) => i.getAsFile())
              .filter((f): f is File => f !== null);
            if (files.length) {
              e.preventDefault();
              files.forEach(addImage);
            }
          }}
        />
        <div className="flex min-w-0 items-center gap-1 px-2 pb-1.5 pt-1">
          <ModelPicker s={s} />
          <label
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--fg-muted)] transition-colors has-focus-visible:outline-2 has-focus-visible:outline-[var(--color-brand-500)] hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
              !s.model.supportsVision && 'opacity-40',
            )}
            title={s.model.supportsVision ? 'Attach image' : 'This model does not accept images'}
          >
            <ImagePlus size={14} />
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="sr-only"
              aria-label="Attach image"
              disabled={!s.model.supportsVision}
              onChange={(e) => [...(e.target.files ?? [])].forEach(addImage)}
            />
          </label>
          <div
            role="radiogroup"
            aria-label="Permission mode"
            className="ml-1 flex shrink-0 rounded-md border border-[var(--border)] p-0.5"
          >
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={s.mode === m.id}
                title={m.hint}
                onClick={() => void setMode(s.id, m.id)}
                className={cn(
                  'whitespace-nowrap rounded px-2 py-0.5 text-[11px] transition-colors',
                  s.mode === m.id
                    ? m.id === 'full-auto'
                      ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                      : m.id === 'auto-edit'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : m.id === 'plan'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'bg-[var(--bg-muted)] font-medium'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
                )}
                aria-label={m.label}
              >
                {/* Short labels when the composer is narrow, so the send button stays inside. */}
                <span className="@md:hidden">{m.short}</span>
                <span className="hidden @md:inline">{m.label}</span>
              </button>
            ))}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <SessionCost s={s} />
            {s.running ? (
              <Button
                size="icon"
                variant="secondary"
                aria-label="Stop"
                title="Stop (Esc)"
                onClick={() => stop(s.id)}
              >
                <Square size={13} fill="currentColor" />
              </Button>
            ) : (
              <Button
                size="icon"
                aria-label="Send"
                title="Send (Enter)"
                disabled={!text.trim() && images.length === 0}
                onClick={submit}
              >
                <ArrowUp size={15} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Chat({ s }: { s: SessionState }) {
  const session = useStore((st) => st.sessions.find((x) => x.id === s.id));
  const rightPanel = useStore((st) => st.rightPanel);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const turnIds = useMemo(() => new Set(s.turns.map((t) => t.turnId)), [s.turns]);
  // Shown once a turn is finished; while one runs, the earlier turns keep theirs.
  const files = useMemo(() => {
    const isTurnStart = (m: Message): boolean =>
      m.role === 'user' && !m.content.some((p) => p.type === 'tool_result');
    const finished = s.running
      ? s.messages.slice(0, Math.max(0, s.messages.findLastIndex(isTurnStart)))
      : s.messages;
    return turnFiles(finished, (id) => s.results[id]?.isError ?? false);
  }, [s.messages, s.results, s.running]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [s.messages.length, s.liveText, s.liveTools.length, s.toolOutput]);

  // Preview cards load after their message; stay at the bottom when they do.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !content.current) return;
    const obs = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    obs.observe(content.current);
    return () => obs.disconnect();
  }, []);

  return (
    <main className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
      <header className="titlebar-drag flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] px-4">
        <SidebarToggle />
        <h2 className="min-w-0 truncate text-sm font-medium">{session?.title ?? 'Session'}</h2>
        <span className="min-w-0 truncate text-xs text-[var(--fg-muted)]" title={s.cwd}>
          {s.cwd}
        </span>
        {s.mcp.some((m) => m.state === 'error') && (
          <span
            className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"
            title={s.mcp
              .filter((m) => m.state === 'error')
              .map((m) => `${m.name}: ${m.error ?? ''}`)
              .join('\n')}
          >
            <AlertTriangle size={12} /> MCP error
          </span>
        )}
        <Button
          variant="ghost"
          size="iconSm"
          className="ml-auto text-[var(--fg-muted)] hover:text-[var(--fg)]"
          aria-label="Toggle right panel"
          title="Toggle right panel"
          aria-pressed={rightPanel}
          onClick={() => setState({ rightPanel: !rightPanel })}
        >
          <PanelRight size={15} />
        </Button>
      </header>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div ref={content} className="mx-auto max-w-3xl px-5 py-4" aria-live="polite">
          {s.messages.length === 0 && !s.running && (
            <div className="py-16 text-center text-sm text-[var(--fg-muted)]">
              <p className="text-base font-medium text-[var(--fg)]">What should we build?</p>
              <p className="mt-1">
                Nexcode can read, edit and run code in {s.cwd.split(/[\\/]/).pop()}.
              </p>
            </div>
          )}
          {s.messages.map((m) => {
            const turn = files.get(m.id);
            return (
              <Fragment key={m.id}>
                <MessageRow m={m} s={s} canUndo={!s.running && turnIds.has(m.id)} />
                {turn && <TurnPreviews cwd={s.cwd} turn={turn} version={s.fileVersion} />}
              </Fragment>
            );
          })}
          <PlanActions s={s} />
          {s.running && (
            <div className="py-1.5">
              {s.liveText && <Markdown text={s.liveText} />}
              {s.liveTools.map((t) => (
                <ToolCard
                  key={t.id}
                  name={t.name}
                  description={t.description}
                  input={{}}
                  result={s.results[t.id]}
                  output={s.toolOutput[t.id]}
                  running
                />
              ))}
              {s.thinking && !s.liveText && (
                <div className="flex items-center gap-2 py-2 text-sm text-[var(--fg-muted)]">
                  <Loader2 size={14} className="animate-spin" /> Thinking…
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <Composer s={s} />
    </main>
  );
}
