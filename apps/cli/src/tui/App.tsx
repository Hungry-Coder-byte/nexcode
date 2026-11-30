import { homedir } from 'node:os';
import { Box, Static, Text, useApp, useInput } from 'ink';
import Spinner from 'ink-spinner';
import TextInput from 'ink-text-input';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  expandCommand,
  listCustomCommands,
  type CustomCommand,
  changedPaths,
  COMMIT_MESSAGE_INSTRUCTIONS,
  commitFiles,
  createAgentSession,
  diffFor,
  gitInfo,
  recentSubjects,
  resolveModel,
  resolveProviderConfig,
  type AgentEvent,
  type AgentSession,
  type PermissionRequest,
  type TodoItem,
  type ToolDisplay,
} from '@nexcode/core';
import { getProvider, listProviders } from '@nexcode/providers';
import {
  errorMessage,
  messageText,
  type ContentPart,
  type Message,
  type PermissionDecision,
  type PermissionMode,
  type ProviderId,
  type Session,
  type Usage,
} from '@nexcode/shared';
import { conversationCost, formatUsd, modelKey, PRICES_CHECKED } from '@nexcode/shared';
import { debugEnabled, log } from '../diagnostics.js';
import { cliVersion, loadCliSettings, updateGlobalSettings, type CliEnv } from '../env.js';
import { colorizeDiff, formatTokens, oneLine, renderMarkdown } from '../render.js';
import { SelectList, type SelectItem } from './SelectList.js';
import { Wizard } from './Wizard.js';

type Item =
  | { id: string; kind: 'banner'; text: string }
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string }
  | {
      id: string;
      kind: 'tool';
      name: string;
      description: string;
      ok: boolean;
      summary: string;
      display?: ToolDisplay | undefined;
    }
  | { id: string; kind: 'info'; text: string }
  | { id: string; kind: 'error'; text: string };

type NewItem = Item extends infer T ? (T extends Item ? Omit<T, 'id'> : never) : never;

interface LiveTool {
  id: string;
  name: string;
  description: string;
  output: string;
}

interface PendingPermission {
  request: PermissionRequest;
  resolve: (d: PermissionDecision) => void;
}

type Picker =
  | { kind: 'model'; items: SelectItem<string>[] }
  | { kind: 'provider'; items: SelectItem<ProviderId>[] }
  | { kind: 'resume'; items: SelectItem<string>[] }
  | { kind: 'mode'; items: SelectItem<PermissionMode>[] }
  | { kind: 'undo'; items: SelectItem<string>[] };

export const SLASH_COMMANDS: { name: string; help: string }[] = [
  { name: '/model', help: 'Switch model' },
  { name: '/provider', help: 'Switch provider' },
  { name: '/login', help: 'Set or replace the API key for a provider' },
  { name: '/clear', help: 'Start a new session' },
  { name: '/compact', help: 'Summarize older messages to free context' },
  { name: '/cost', help: 'Show the estimated cost of this session' },
  { name: '/commit', help: 'Commit the files this session changed (/commit [message])' },
  { name: '/resume', help: 'Resume a previous session in this folder' },
  { name: '/undo', help: 'Undo the last turn (restores files)' },
  { name: '/permissions', help: 'Show rules and change the permission mode' },
  { name: '/mcp', help: 'Show MCP server status' },
  { name: '/help', help: 'Show commands and shortcuts' },
  { name: '/exit', help: 'Quit' },
];

/** "$0.42" for the session so far; "$0.42+" when some of it used a model without a known price. */
function sessionCostLabel(s: AgentSession): string {
  const c = conversationCost(
    s.agent.messages,
    modelKey(s.agent.provider.id, s.agent.model.id),
    s.settings.pricing,
  );
  return c.unpriced.length && c.usd === 0
    ? '$ –'
    : `${formatUsd(c.usd)}${c.unpriced.length ? '+' : ''}`;
}

const MODES: PermissionMode[] = ['plan', 'ask', 'auto-edit', 'full-auto'];
let itemSeq = 0;
const nextId = (): string => `i${String(++itemSeq)}`;

export interface AppProps {
  env: CliEnv;
  cwd: string;
  initial?: { providerId: ProviderId; modelId: string } | undefined;
  resumeId?: string | undefined;
  mode?: PermissionMode | undefined;
  /** Set when the session works in its own git worktree. */
  worktree?: Session['worktree'];
}

export function App({ env, cwd, initial, resumeId, mode, worktree }: AppProps) {
  const { exit } = useApp();
  const [items, setItems] = useState<Item[]>([
    { id: nextId(), kind: 'banner', text: `Nexcode ${cliVersion()} · ${cwd}` },
  ]);
  const [selection, setSelection] = useState(initial);
  const [wizard, setWizard] = useState<{ providerId?: ProviderId } | undefined>(
    initial ? undefined : {},
  );
  const [session, setSession] = useState<AgentSession | undefined>();
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [liveTools, setLiveTools] = useState<LiveTool[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [usage, setUsage] = useState<Usage | undefined>();
  const [permission, setPermission] = useState<PendingPermission | undefined>();
  const [picker, setPicker] = useState<Picker | undefined>();
  const [permMode, setPermMode] = useState<PermissionMode>('ask');
  const abortRef = useRef<AbortController | undefined>(undefined);
  const textRef = useRef('');
  const flushTimer = useRef<NodeJS.Timeout | undefined>(undefined);
  const sessionRef = useRef<AgentSession | undefined>(undefined);

  const add = useCallback((item: NewItem) => {
    setItems((xs) => [...xs, { ...item, id: nextId() }]);
  }, []);
  const info = useCallback((text: string) => add({ kind: 'info', text }), [add]);
  const fail = useCallback((text: string) => add({ kind: 'error', text }), [add]);

  const requestPermission = useCallback(
    (request: PermissionRequest, signal: AbortSignal) =>
      new Promise<PermissionDecision>((resolve) => {
        const done = (d: PermissionDecision): void => {
          setPermission(undefined);
          resolve(d);
        };
        signal.addEventListener('abort', () => done('deny'), { once: true });
        setPermission({ request, resolve: done });
      }),
    [],
  );

  const replayHistory = useCallback(
    (messages: Message[]) => {
      const recent = messages.slice(-20);
      if (messages.length > recent.length)
        info(`… ${String(messages.length - recent.length)} earlier messages`);
      for (const m of recent) {
        if (m.role === 'user' && !m.content.some((p) => p.type === 'tool_result'))
          add({ kind: 'user', text: messageText(m) });
        else if (m.role === 'assistant') {
          const t = messageText(m);
          if (t.trim()) add({ kind: 'assistant', text: t });
          for (const p of m.content)
            if (p.type === 'tool_call')
              add({ kind: 'tool', name: p.name, description: p.name, ok: true, summary: '' });
        }
      }
    },
    [add, info],
  );

  const startSession = useCallback(
    async (sel: { providerId: ProviderId; modelId: string }, sessionId?: string) => {
      setLoading(true);
      try {
        const previous = sessionRef.current;
        const settings = await loadCliSettings(env, cwd, worktree);
        const s = await createAgentSession({
          worktree,
          workspaceRoot: cwd,
          dataDir: env.dataDir,
          providerId: sel.providerId,
          modelId: sel.modelId,
          secrets: env.secrets,
          settings,
          sessionId,
          home: env.home,
          permissionMode: mode ?? previous?.agent.permissions.mode,
          requestPermission,
        });
        await previous?.dispose();
        sessionRef.current = s;
        setSession(s);
        setPermMode(s.agent.permissions.mode);
        setUsage(s.agent.totalUsage);
        setTodos([]);
        if (s.ignoredProjectKeys.length)
          fail(
            `This project's .nexcode/settings.json sets ${s.ignoredProjectKeys.join(', ')} — ignored because the project is not trusted. Review the file, then run "nexcode trust" to apply it.`,
          );
        const failed = s.mcp.status().filter((m) => m.state === 'error');
        for (const m of failed)
          fail(`MCP server "${m.name}" failed: ${m.error ?? 'unknown error'}`);
        if (sessionId) {
          info(`Resumed "${s.session.title}"`);
          replayHistory(s.agent.messages);
        }
      } catch (err) {
        fail(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [cwd, env, fail, info, mode, replayHistory, requestPermission],
  );

  useEffect(() => {
    if (selection && !sessionRef.current) void startSession(selection, resumeId);
  }, [selection, resumeId, startSession]);

  useEffect(
    () => () => {
      void sessionRef.current?.dispose();
    },
    [],
  );

  const flushText = useCallback(() => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = undefined;
    setStreamText(textRef.current);
  }, []);

  const finalizeText = useCallback(() => {
    if (textRef.current.trim()) add({ kind: 'assistant', text: textRef.current });
    textRef.current = '';
    flushText();
  }, [add, flushText]);

  const handleEvent = useCallback(
    (e: AgentEvent) => {
      switch (e.type) {
        case 'text_delta':
          textRef.current += e.text;
          flushTimer.current ??= setTimeout(flushText, 50);
          break;
        case 'tool_call_start':
          finalizeText();
          break;
        case 'tool_call':
          finalizeText();
          setLiveTools((ts) => [
            ...ts.filter((t) => t.id !== e.toolCall.id),
            { id: e.toolCall.id, name: e.toolCall.name, description: e.description, output: '' },
          ]);
          break;
        case 'tool_output':
          setLiveTools((ts) =>
            ts.map((t) =>
              t.id === e.toolCallId ? { ...t, output: (t.output + e.chunk).slice(-2_000) } : t,
            ),
          );
          break;
        case 'hook':
          info(e.blocked ? `${e.event} hook: ${e.message}` : `Warning: ${e.message}`);
          break;
        case 'checks':
          info(
            e.problems
              ? `Checks: ${String(e.problems)} ${e.problems === 1 ? 'problem' : 'problems'} in the edited files (sent to the model to fix)`
              : 'Checks: no problems in the edited files',
          );
          break;
        case 'tool_result': {
          setLiveTools((ts) => {
            const live = ts.find((t) => t.id === e.toolCallId);
            add({
              kind: 'tool',
              name: e.toolName,
              description: live?.description ?? e.toolName,
              ok: !e.isError,
              summary: e.isError
                ? oneLine(e.content, 200)
                : e.display?.kind === 'shell'
                  ? oneLine(e.content.split('\n').slice(-4).join(' '), 160)
                  : '',
              display: e.display,
            });
            return ts.filter((t) => t.id !== e.toolCallId);
          });
          break;
        }
        case 'todos':
          setTodos(e.todos);
          break;
        case 'usage':
          setUsage(e.total);
          break;
        case 'compaction':
          info(`Compacted ${String(e.summarizedMessages)} older messages into a summary.`);
          break;
        case 'error':
          finalizeText();
          fail(e.message);
          break;
        case 'done':
          finalizeText();
          if (e.reason === 'aborted') info('Interrupted.');
          break;
        default:
          break;
      }
    },
    [add, fail, finalizeText, flushText, info],
  );

  const [customCommands, setCustomCommands] = useState<CustomCommand[]>([]);
  useEffect(() => {
    void listCustomCommands(cwd, env.home ?? homedir()).then(setCustomCommands, () => undefined);
  }, [cwd, env.home]);

  const send = useCallback(
    async (text: string, content?: ContentPart[]) => {
      const s = sessionRef.current;
      if (!s) return;
      add({ kind: 'user', text });
      setBusy(true);
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        for await (const e of s.agent.run(content ?? text, ac.signal)) handleEvent(e);
      } catch (err) {
        fail(errorMessage(err));
      } finally {
        setBusy(false);
        setLiveTools([]);
        abortRef.current = undefined;
      }
    },
    [add, fail, handleEvent],
  );

  const runCommand = useCallback(
    async (line: string) => {
      const [cmd = '', ...rest] = line.trim().split(/\s+/);
      const arg = rest.join(' ');
      const s = sessionRef.current;
      switch (cmd) {
        case '/exit':
        case '/quit':
          log('exit: /exit command');
          await s?.dispose();
          exit();
          return;
        case '/help':
          info(
            [
              ...SLASH_COMMANDS.map((c) => `${c.name.padEnd(13)} ${c.help}`),
              ...(customCommands.length
                ? [
                    '',
                    'Custom commands (.nexcode/commands/*.md):',
                    ...customCommands.map(
                      (c) =>
                        `/${c.name.padEnd(12)} ${c.description}${c.source === 'global' ? ' (global)' : ''}`,
                    ),
                  ]
                : []),
              '',
              'Esc            Interrupt the agent',
              'Shift+Tab      Cycle permission mode',
              'Ctrl+C         Quit',
            ].join('\n'),
          );
          return;
        case '/clear':
          if (selection) {
            info('— new session —');
            sessionRef.current = undefined;
            await startSession(selection);
          }
          return;
        case '/model': {
          if (!s) return;
          const config = await resolveProviderConfig(s.agent.provider.id, s.settings, env.secrets);
          const models = await s.agent.provider.listModels(config).catch((err: unknown) => {
            fail(errorMessage(err));
            return [];
          });
          setPicker({
            kind: 'model',
            items: models.map((m) => ({
              label: m.id,
              value: m.id,
              hint: `${String(Math.round(m.contextWindow / 1000))}k${m.id === s.agent.model.id ? ' · current' : ''}`,
            })),
          });
          return;
        }
        case '/provider':
          setPicker({
            kind: 'provider',
            items: listProviders().map((p) => ({
              label: p.displayName,
              value: p.id,
              disabled: p.status !== 'available',
              hint: p.status !== 'available' ? 'Coming soon' : p.metadata.description,
            })),
          });
          return;
        case '/login': {
          const id = (arg || s?.agent.provider.id) as ProviderId | undefined;
          setWizard(id ? { providerId: id } : {});
          return;
        }
        case '/cost': {
          if (!s) return;
          const c = conversationCost(
            s.agent.messages,
            modelKey(s.agent.provider.id, s.agent.model.id),
            s.settings.pricing,
          );
          const u = s.agent.totalUsage;
          info(
            [
              `Estimated cost: ${formatUsd(c.usd)}`,
              `Tokens: ${formatTokens(u.inputTokens)} input, ${formatTokens(u.cacheReadTokens)} cache read, ${formatTokens(u.cacheWriteTokens)} cache write, ${formatTokens(u.outputTokens)} output`,
              c.unpriced.length
                ? `No price for ${c.unpriced.join(', ')}: add one under "pricing" in settings (nexcode config set).`
                : '',
              `List prices checked ${PRICES_CHECKED}; local models are free.`,
            ]
              .filter(Boolean)
              .join('\n'),
          );
          return;
        }
        case '/commit': {
          if (!s) return;
          if (s.agent.isRunning) return fail('Wait for the agent to finish before committing.');
          setBusy(true);
          try {
            const repo = await gitInfo(s.workspace.root);
            if (!repo) return fail('This folder is not a git repository.');
            const files = await changedPaths(repo.root, await s.agent.changedFiles());
            if (!files.length)
              return info('Nothing to commit: this session has no uncommitted changes.');
            let message = arg;
            if (!message) {
              info(`Drafting a commit message with ${s.agent.model.id}…`);
              const [diff, subjects] = await Promise.all([
                diffFor(repo.root, files),
                recentSubjects(repo.root),
              ]);
              message = await s.agent.complete(
                COMMIT_MESSAGE_INSTRUCTIONS,
                `${subjects.length ? `Recent commit subjects in this repository:\n${subjects.join('\n')}\n\n` : ''}Diff to describe:\n${diff}`,
              );
            }
            const hash = await commitFiles(repo.root, files, message);
            info(
              `Committed ${hash} on ${repo.branch ?? 'detached HEAD'} (${String(files.length)} ${files.length === 1 ? 'file' : 'files'}):\n${message}`,
            );
          } catch (err) {
            fail(errorMessage(err));
          } finally {
            setBusy(false);
          }
          return;
        }
        case '/compact':
          if (!s) return;
          setBusy(true);
          try {
            const n = await s.agent.compact();
            info(n ? `Compacted ${String(n)} messages.` : 'Nothing to compact yet.');
          } catch (err) {
            fail(errorMessage(err));
          } finally {
            setBusy(false);
          }
          return;
        case '/resume': {
          if (!s) return;
          const sessions: Session[] = (await s.store.list({ cwd: s.workspace.root })).filter(
            (x) => x.id !== s.session.id && x.messageCount > 0,
          );
          if (!sessions.length) return info('No previous sessions in this folder.');
          setPicker({
            kind: 'resume',
            items: sessions.map((x) => ({
              label: x.title,
              value: x.id,
              hint: `${new Date(x.updatedAt).toLocaleString()} · ${String(x.messageCount)} msgs · ${x.modelId}`,
            })),
          });
          return;
        }
        case '/undo': {
          if (!s) return;
          const turns = s.agent.turns();
          if (!turns.length) return info('Nothing to undo.');
          setPicker({
            kind: 'undo',
            items: [...turns].reverse().map((t) => ({
              label: oneLine(t.text, 70),
              value: t.turnId,
              hint: new Date(t.createdAt).toLocaleTimeString(),
            })),
          });
          return;
        }
        case '/permissions': {
          if (!s) return;
          const rules = s.agent.permissions.rules;
          info(
            `Mode: ${s.agent.permissions.mode}\nAllow: ${rules.allow.join(', ') || '(none)'}\nDeny: ${rules.deny.join(', ') || '(none)'}\nRules live in .nexcode/settings.json`,
          );
          setPicker({
            kind: 'mode',
            items: MODES.map((m) => ({
              label: m,
              value: m,
              hint:
                m === 'plan'
                  ? 'read-only: investigate and propose a plan, change nothing'
                  : m === 'ask'
                    ? 'ask before edits and commands'
                    : m === 'auto-edit'
                      ? 'edit files freely, ask for commands'
                      : 'run everything (dangerous commands still ask)',
            })),
          });
          return;
        }
        case '/mcp': {
          if (!s) return;
          const status = s.mcp.status();
          if (!status.length)
            return info(
              'No MCP servers configured. Add them under "mcpServers" in ~/.nexcode/settings.json or .nexcode/settings.json.',
            );
          info(
            status
              .map(
                (m) =>
                  `${m.state === 'connected' ? '●' : '○'} ${m.name} (${m.config.type}) — ${m.state}${m.error ? `: ${m.error}` : ''}${m.tools.length ? `\n   tools: ${m.tools.map((t) => t.name).join(', ')}` : ''}`,
              )
              .join('\n'),
          );
          return;
        }
        default: {
          const custom = customCommands.find((c) => `/${c.name}` === cmd.toLowerCase());
          if (!custom) {
            fail(`Unknown command ${cmd}. Type /help.`);
            return;
          }
          if (busy) return;
          await send(line, [
            { type: 'text', text: line },
            {
              type: 'text',
              text: expandCommand(custom, arg),
              attachment: `command /${custom.name}`,
            },
          ]);
        }
      }
    },
    [busy, customCommands, env.secrets, exit, fail, info, selection, send, startSession],
  );

  const onPick = useCallback(
    async (p: Picker, value: string) => {
      setPicker(undefined);
      const s = sessionRef.current;
      if (!s) return;
      try {
        if (p.kind === 'model') {
          const config = await resolveProviderConfig(s.agent.provider.id, s.settings, env.secrets);
          await s.agent.setModel(
            s.agent.provider,
            config,
            await resolveModel(s.agent.provider, config, value),
          );
          setSelection({ providerId: s.agent.provider.id, modelId: value });
          await updateGlobalSettings(env, (x) => ({
            ...x,
            defaultProvider: s.agent.provider.id,
            defaultModel: value,
          }));
          info(`Model: ${value}`);
        } else if (p.kind === 'provider') {
          const provider = getProvider(value as ProviderId);
          const config = await resolveProviderConfig(provider.id, s.settings, env.secrets);
          if (provider.metadata.requiresApiKey && !config.apiKey) {
            setWizard({ providerId: provider.id });
            return;
          }
          const models = await provider.listModels(config);
          setPicker({ kind: 'model', items: models.map((m) => ({ label: m.id, value: m.id })) });
          await s.agent.setModel(
            provider,
            config,
            models[0] ??
              (await resolveModel(provider, config, provider.metadata.defaultModel ?? '')),
          );
          info(`Provider: ${provider.displayName} — pick a model`);
        } else if (p.kind === 'resume') {
          const target = (await s.store.get(value)) ?? s.session;
          sessionRef.current = undefined;
          await startSession({ providerId: target.providerId, modelId: target.modelId }, value);
        } else if (p.kind === 'mode') {
          s.agent.permissions.mode = value as PermissionMode;
          setPermMode(value as PermissionMode);
          info(`Permission mode: ${value}`);
        } else {
          const res = await s.agent.undo(value);
          if (res)
            info(
              `Undid ${String(res.removedMessages)} messages; restored ${String(res.restoredFiles.length)} file(s)${res.restoredFiles.length ? `:\n  ${res.restoredFiles.join('\n  ')}` : ''}`,
            );
        }
      } catch (err) {
        fail(errorMessage(err));
      }
    },
    [env, fail, info, startSession],
  );

  useInput((ch, key) => {
    if (debugEnabled) {
      const mods = Object.entries(key)
        .filter(([, v]) => v === true)
        .map(([k]) => k);
      log(`key ${JSON.stringify(ch)} [${mods.join(',')}] busy=${String(busy)}`);
    }
    if (key.escape && busy && !permission) abortRef.current?.abort();
    if (key.ctrl && ch === 'c') {
      if (busy) abortRef.current?.abort();
      else {
        log('exit: Ctrl+C');
        void sessionRef.current?.dispose().finally(() => exit());
      }
    }
    if (key.tab && key.shift && sessionRef.current && !picker && !permission) {
      const next =
        MODES[(MODES.indexOf(sessionRef.current.agent.permissions.mode) + 1) % MODES.length] ??
        'ask';
      sessionRef.current.agent.permissions.mode = next;
      setPermMode(next);
    }
    if (permission) {
      if (ch === 'y' || ch === '1') permission.resolve('allow_once');
      else if (ch === 'a' || ch === '2') permission.resolve('allow_always');
      else if (ch === 'n' || ch === '3' || key.escape) permission.resolve('deny');
    }
  });

  const onSubmit = (value: string): void => {
    const text = value.trim();
    setInput('');
    if (!text || busy) return;
    if (text.startsWith('/')) void runCommand(text);
    else void send(text);
  };

  const suggestions =
    input.startsWith('/') && !input.includes(' ')
      ? [
          ...SLASH_COMMANDS,
          ...customCommands.map((c) => ({ name: `/${c.name}`, help: c.description })),
        ].filter((c) => c.name.startsWith(input))
      : [];

  return (
    <Box flexDirection="column">
      <Static items={items}>{(item) => <ItemView key={item.id} item={item} />}</Static>

      {wizard && (
        <Wizard
          env={env}
          providerId={wizard.providerId}
          existingBaseUrl={undefined}
          onDone={(r) => {
            setWizard(undefined);
            setSelection(r);
            sessionRef.current = undefined;
            void startSession(r);
          }}
          {...(selection ? { onCancel: () => setWizard(undefined) } : {})}
        />
      )}

      {!wizard && (
        <Box flexDirection="column">
          {streamText.trim() && <Text>{renderMarkdown(streamText)}</Text>}
          {liveTools.map((t) => (
            <Box key={t.id} flexDirection="column">
              <Text>
                <Text color="yellow">
                  <Spinner type="dots" />
                </Text>{' '}
                {oneLine(t.description)}
              </Text>
              {t.output && <Text dimColor>{t.output.split('\n').slice(-6).join('\n')}</Text>}
            </Box>
          ))}
          {todos.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              {todos.map((t) => (
                <Text key={t.id} dimColor={t.status === 'completed'}>
                  {t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐'}{' '}
                  {t.content}
                </Text>
              ))}
            </Box>
          )}
          {permission && <PermissionPrompt request={permission.request} />}
          {picker && (
            <SelectList
              title={
                picker.kind === 'model'
                  ? 'Select model'
                  : picker.kind === 'provider'
                    ? 'Select provider'
                    : picker.kind === 'resume'
                      ? 'Resume session'
                      : picker.kind === 'mode'
                        ? 'Permission mode'
                        : 'Undo back to (and including) turn'
              }
              items={picker.items as SelectItem<string>[]}
              onSelect={(v) => void onPick(picker, v)}
              onCancel={() => setPicker(undefined)}
            />
          )}
          {!picker && !permission && (
            <Box borderStyle="round" borderColor={busy ? 'gray' : 'cyan'} paddingX={1}>
              {loading ? (
                <Text>
                  <Spinner type="dots" /> Starting session…
                </Text>
              ) : busy ? (
                <Text dimColor>
                  <Spinner type="dots" /> Working… (Esc to interrupt)
                </Text>
              ) : (
                <>
                  <Text color="cyan">› </Text>
                  <TextInput
                    value={input}
                    onChange={setInput}
                    onSubmit={onSubmit}
                    placeholder="Ask Nexcode to do something, or type /help"
                  />
                </>
              )}
            </Box>
          )}
          {suggestions.length > 0 && !busy && (
            <Box flexDirection="column" paddingX={2}>
              {suggestions.map((c) => (
                <Text key={c.name} dimColor>
                  {c.name.padEnd(13)} {c.help}
                </Text>
              ))}
            </Box>
          )}
          {session && (
            <Box paddingX={1} justifyContent="space-between">
              <Text dimColor>
                {session.agent.provider.displayName} · {session.agent.model.id}
              </Text>
              <Text dimColor>
                mode:{' '}
                <Text
                  color={
                    permMode === 'full-auto'
                      ? 'red'
                      : permMode === 'auto-edit'
                        ? 'yellow'
                        : permMode === 'plan'
                          ? 'cyan'
                          : 'green'
                  }
                >
                  {permMode}
                </Text>
                {usage
                  ? ` · ${formatTokens(usage.inputTokens + usage.cacheReadTokens)} in / ${formatTokens(usage.outputTokens)} out · ${sessionCostLabel(session)}`
                  : ''}
              </Text>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}

function PermissionPrompt({ request }: { request: PermissionRequest }) {
  const input = request.input;
  const detail =
    request.toolName === 'shell'
      ? String(input.command)
      : request.toolName === 'write_file'
        ? `${String(input.path)} (${String(String(input.content).split('\n').length)} lines)`
        : request.toolName === 'edit_file'
          ? `${String(input.path)}\n- ${oneLine(String(input.old_string), 200)}\n+ ${oneLine(String(input.new_string), 200)}`
          : JSON.stringify(input, null, 2).slice(0, 800);
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={request.dangerous ? 'red' : 'yellow'}
      paddingX={1}
    >
      <Text bold color={request.dangerous ? 'red' : 'yellow'}>
        {request.dangerous
          ? `⚠ Potentially dangerous: ${request.dangerous}`
          : 'Permission required'}
      </Text>
      <Text>{request.description}</Text>
      <Text dimColor>{detail}</Text>
      <Text>
        <Text color="green">[y]</Text> allow once · <Text color="cyan">[a]</Text> always allow{' '}
        <Text dimColor>({request.suggestedRule})</Text> · <Text color="red">[n]</Text> deny
      </Text>
    </Box>
  );
}

function ItemView({ item }: { item: Item }) {
  switch (item.kind) {
    case 'banner':
      return (
        <Box flexDirection="column" marginBottom={1}>
          <Text bold color="cyan">
            ◆ {item.text}
          </Text>
          <Text dimColor>
            Type a task, /help for commands. Esc interrupts, Shift+Tab cycles permission mode.
          </Text>
        </Box>
      );
    case 'user':
      return (
        <Box marginTop={1}>
          <Text color="cyan" bold>
            {'> '}
          </Text>
          <Text>{item.text}</Text>
        </Box>
      );
    case 'assistant':
      return <Text>{renderMarkdown(item.text)}</Text>;
    case 'tool':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={item.ok ? 'green' : 'red'}>{item.ok ? '✓' : '✗'}</Text>{' '}
            {oneLine(item.description)}
            {item.display?.kind === 'diff' ? (
              <Text
                dimColor
              >{`  +${String(item.display.additions)} -${String(item.display.deletions)}`}</Text>
            ) : null}
          </Text>
          {item.display?.kind === 'diff' && <Text>{colorizeDiff(item.display.diff, 30)}</Text>}
          {item.summary && <Text dimColor>{`  ${item.summary}`}</Text>}
        </Box>
      );
    case 'info':
      return <Text dimColor>{item.text}</Text>;
    case 'error':
      return <Text color="red">✗ {item.text}</Text>;
  }
}
