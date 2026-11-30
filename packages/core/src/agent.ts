import {
  addUsage,
  createMessage,
  EMPTY_USAGE,
  errorMessage,
  messageText,
  newId,
  modelKey,
  truncateMiddle,
  type ContentPart,
  type Message,
  type ModelInfo,
  type PermissionDecision,
  type ReasoningPart,
  type Session,
  type ToolCall,
  type ToolCallPart,
  type ToolResultPart,
  type Usage,
} from '@nexcode/shared';
import {
  ProviderError,
  type LLMProvider,
  type ProviderConfig,
  type StopReason,
} from '@nexcode/providers';
import { z } from 'zod';
import { Channel } from './channel.js';
import {
  budgetFor,
  compactionSplit,
  estimateTokens,
  PLAN_MODE_INSTRUCTIONS,
  shouldCompact,
  SUMMARY_INSTRUCTIONS,
  transcriptForSummary,
} from './context.js';
import type { PermissionPolicy, PermissionRequest } from './permissions.js';
import { isTurnStart, type CheckpointManager, type SessionStore } from './sessions.js';
import { MAX_TOOL_OUTPUT_CHARS } from './tools/fs-tools.js';
import { ProcessManager } from './tools/process-manager.js';
import {
  toToolDefinition,
  type AnyTool,
  type TodoItem,
  type ToolDisplay,
  type ToolKind,
} from './tools/types.js';
import type { Workspace } from './workspace.js';
import { expandMentions } from './mentions.js';
import { formatCheckReport, runChecks, type CheckSpec } from './checks.js';
import { runHooks, type HookEvent, type HookOutcome, type Hooks } from './hooks.js';
import type { BrowserSession } from './browser.js';

/** How many times a Stop hook may send the agent back to work in one turn. */
const MAX_STOP_CONTINUATIONS = 3;
import path from 'node:path';

/** Stand-in tool used to ask permission before running project checks (never offered to models). */
const RUN_CHECKS_TOOL: AnyTool = {
  name: 'run_checks',
  description: 'Run the project type checker and linters on edited files.',
  kind: 'execute',
  schema: z.object({ checks: z.array(z.string()), commands: z.array(z.string()) }),
  describe: (i: { checks: string[]; commands: string[] }) =>
    `Run project checks after edits: ${i.checks.join(', ')}`,
  ruleSubject: (i: { checks: string[]; commands: string[] }) => i.checks.join(','),
  execute: () => Promise.resolve({ content: '' }),
};

/** Tool kinds a research sub-agent may use. */
const SUBAGENT_RESEARCH_KINDS = new Set<AnyTool['kind']>(['read', 'meta', 'network']);

const SUBAGENT_INSTRUCTIONS = `# Sub-agent
You are a sub-agent: another agent delegated the task in the next message to you. You can't see its conversation or ask the user questions, so work from the task description and the codebase.
- Do the task, then reply with a concise report for the agent that delegated it: what you found or changed (with file paths and line numbers where useful), how you verified it, and anything left unresolved.
- Your report is your final message; don't ask follow-up questions.`;
const SUBAGENT_RESEARCH_NOTE =
  'This is a research task: you can read and search but not change files or run commands.';

/** Tool kinds offered to the model in plan mode (network tools still ask before fetching). */
const PLAN_MODE_KINDS = new Set<AnyTool['kind']>(['read', 'meta', 'network']);

export type DoneReason = 'completed' | 'max_turns' | 'aborted' | 'error' | 'refusal' | 'max_tokens';

export type AgentEvent =
  | { type: 'turn_start'; turnId: string }
  | { type: 'request_start'; requestIndex: number }
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; argsDelta: string }
  | { type: 'tool_call'; toolCall: ToolCall; description: string; kind: ToolKind | 'unknown' }
  | { type: 'permission_request'; request: PermissionRequest }
  | {
      type: 'permission_decision';
      toolCallId: string;
      allowed: boolean;
      source: 'rule' | 'mode' | 'user';
      reason: string;
    }
  | { type: 'tool_output'; toolCallId: string; chunk: string }
  /** A hook blocked something or failed to run (shown to the user). */
  | { type: 'hook'; event: HookEvent; blocked: boolean; message: string }
  /** Project checks ran after edits; `report` was appended to the tool result of `toolCallId`. */
  | { type: 'checks'; toolCallId: string; report: string; problems: number }
  | {
      type: 'tool_result';
      toolCallId: string;
      toolName: string;
      content: string;
      isError: boolean;
      display?: ToolDisplay | undefined;
      durationMs: number;
    }
  | { type: 'todos'; todos: TodoItem[] }
  | { type: 'usage'; usage: Usage; total: Usage }
  | { type: 'message'; message: Message }
  | { type: 'compaction'; summarizedMessages: number }
  | { type: 'error'; code: string; message: string }
  | { type: 'done'; reason: DoneReason };

export interface AgentOptions {
  provider: LLMProvider;
  providerConfig: ProviderConfig;
  model: ModelInfo;
  workspace: Workspace;
  systemPrompt: string;
  permissions: PermissionPolicy;
  /** Asks the user to approve a tool call. Must resolve even when `signal` aborts. */
  requestPermission: (req: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>;
  tools: AnyTool[];
  /** Project checks run after file edits (see checks.ts); empty or undefined disables them. */
  checks?: CheckSpec[] | undefined;
  messages?: Message[];
  store?: SessionStore | undefined;
  session?: Session | undefined;
  checkpoints?: CheckpointManager | undefined;
  processes?: ProcessManager;
  maxTurns?: number;
  shellTimeoutMs?: number;
  maxOutputTokens?: number;
  /** Headless browser for the `browser` tool; shared with sub-agents. */
  browser?: BrowserSession | undefined;
  /** Shell commands run on agent events (see hooks.ts). */
  hooks?: Hooks | undefined;
  /** Set on sub-agents: file snapshots go to this (parent) turn, and `task` is not offered. */
  parentTurnId?: string | undefined;
}

/** Reads the live abort state (a function call prevents stale control-flow narrowing). */
const aborted = (s: AbortSignal): boolean => s.aborted;

const CANCELLED = 'Cancelled by the user before the tool finished.';

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

export class Agent {
  messages: Message[];
  todos: TodoItem[] = [];
  totalUsage: Usage = { ...EMPTY_USAGE };
  readonly processes: ProcessManager;
  private opts: AgentOptions;
  private running = false;
  private checksConsent: 'allowed' | 'denied' | undefined;
  /** Tokens used by sub-agents during the current tool batch. */
  private subUsage: Usage | undefined;

  constructor(opts: AgentOptions) {
    this.opts = opts;
    this.messages = [...(opts.messages ?? [])];
    this.processes = opts.processes ?? new ProcessManager();
    for (const m of this.messages)
      if (m.usage) this.totalUsage = addUsage(this.totalUsage, m.usage);
  }

  get isRunning(): boolean {
    return this.running;
  }

  get model(): ModelInfo {
    return this.opts.model;
  }

  get provider(): LLMProvider {
    return this.opts.provider;
  }

  get session(): Session | undefined {
    return this.opts.session;
  }

  get checkpoints(): CheckpointManager | undefined {
    return this.opts.checkpoints;
  }

  get workspace(): Workspace {
    return this.opts.workspace;
  }

  get permissions(): PermissionPolicy {
    return this.opts.permissions;
  }

  get tools(): AnyTool[] {
    return this.opts.tools;
  }

  setTools(tools: AnyTool[]): void {
    this.opts = { ...this.opts, tools };
  }

  /** Switches provider/model for subsequent requests (history is kept). */
  async setModel(provider: LLMProvider, config: ProviderConfig, model: ModelInfo): Promise<void> {
    this.opts = { ...this.opts, provider, providerConfig: config, model };
    if (this.opts.store && this.opts.session) {
      this.opts.session = await this.opts.store.update(this.opts.session.id, {
        providerId: provider.id,
        modelId: model.id,
      });
    }
  }

  setSystemPrompt(systemPrompt: string): void {
    this.opts = { ...this.opts, systemPrompt };
  }

  private async persist(messages: Message[]): Promise<void> {
    if (this.opts.store && this.opts.session) {
      this.opts.session = await this.opts.store.appendMessages(this.opts.session.id, messages);
    }
  }

  private async push(ch: Channel<AgentEvent>, message: Message): Promise<void> {
    this.messages.push(message);
    await this.persist([message]);
    ch.push({ type: 'message', message });
  }

  /** User turns in this session, oldest first. */
  /** Absolute paths of every file this session's turns changed (from their checkpoints). */
  async changedFiles(): Promise<string[]> {
    const cp = this.checkpoints;
    if (!cp) return [];
    const files = new Set<string>();
    for (const t of this.turns()) for (const f of await cp.filesChanged(t.turnId)) files.add(f);
    return [...files];
  }

  turns(): { turnId: string; text: string; createdAt: string }[] {
    return this.messages
      .filter(isTurnStart)
      .filter((m) => !m.isSummary)
      .map((m) => ({ turnId: m.id, text: messageText(m), createdAt: m.createdAt }));
  }

  /**
   * Undoes `turnId` and every later turn: restores files changed by those turns from their
   * checkpoints and removes the messages from history.
   */
  async undo(
    turnId?: string,
  ): Promise<{ restoredFiles: string[]; removedMessages: number; turnId: string } | undefined> {
    if (this.running) throw new Error('Cannot undo while the agent is running.');
    const turns = this.turns();
    const target = turnId ?? turns.at(-1)?.turnId;
    if (!target) return undefined;
    const idx = turns.findIndex((t) => t.turnId === target);
    if (idx === -1) throw new Error(`Unknown turn: ${target}`);
    const affected = turns.slice(idx).map((t) => t.turnId);
    const restoredFiles = this.opts.checkpoints
      ? await this.opts.checkpoints.restore(affected)
      : [];
    const cut = this.messages.findIndex((m) => m.id === target);
    const removedMessages = this.messages.length - cut;
    this.messages = this.messages.slice(0, cut);
    if (this.opts.store && this.opts.session) {
      this.opts.session = await this.opts.store.replaceMessages(
        this.opts.session.id,
        this.messages,
      );
    }
    return { restoredFiles, removedMessages, turnId: target };
  }

  /**
   * One-off request to the session's model outside the conversation (e.g. drafting a commit
   * message). Not added to the history; returns the reply text.
   */
  async complete(
    system: string,
    prompt: string,
    signal: AbortSignal = new AbortController().signal,
    maxOutputTokens = 1_000,
  ): Promise<string> {
    let text = '';
    for await (const ev of this.opts.provider.stream(
      {
        config: this.opts.providerConfig,
        model: this.opts.model.id,
        system,
        messages: [createMessage('user', prompt)],
        maxOutputTokens,
      },
      signal,
    )) {
      if (ev.type === 'text_delta') text += ev.text;
      else if (ev.type === 'error') throw ev.error;
    }
    return text.trim();
  }

  /** Summarizes older history into a single message. Returns false if there was nothing to compact. */
  async compact(signal: AbortSignal = new AbortController().signal): Promise<number> {
    const split = compactionSplit(this.messages);
    if (split === 0) return 0;
    const older = this.messages.slice(0, split);
    let summary = '';
    for await (const ev of this.opts.provider.stream(
      {
        config: this.opts.providerConfig,
        model: this.opts.model.id,
        system: SUMMARY_INSTRUCTIONS,
        messages: [createMessage('user', transcriptForSummary(older))],
        maxOutputTokens: 4_000,
      },
      signal,
    )) {
      if (ev.type === 'text_delta') summary += ev.text;
      else if (ev.type === 'error') throw ev.error;
    }
    if (!summary.trim()) throw new Error('The model returned an empty summary.');
    const summaryMessage: Message = {
      ...createMessage('user', `Summary of the earlier conversation:\n\n${summary.trim()}`),
      isSummary: true,
    };
    this.messages = [summaryMessage, ...this.messages.slice(split)];
    if (this.opts.store && this.opts.session) {
      this.opts.session = await this.opts.store.replaceMessages(
        this.opts.session.id,
        this.messages,
      );
    }
    return older.length;
  }

  /** Runs one user turn to completion, streaming events. */
  run(
    input: string | ContentPart[],
    signal: AbortSignal = new AbortController().signal,
  ): AsyncIterable<AgentEvent> {
    if (this.running) throw new Error('The agent is already running.');
    this.running = true;
    const ch = new Channel<AgentEvent>();
    void this.loop(input, signal, ch)
      .catch((err: unknown) => {
        if (aborted(signal)) ch.push({ type: 'done', reason: 'aborted' });
        else {
          ch.push({ type: 'error', code: 'internal', message: errorMessage(err) });
          ch.push({ type: 'done', reason: 'error' });
        }
      })
      .finally(() => {
        this.running = false;
        ch.close();
      });
    return ch;
  }

  private async loop(
    input: string | ContentPart[],
    signal: AbortSignal,
    ch: Channel<AgentEvent>,
  ): Promise<void> {
    let content = await expandMentions(input, this.opts.workspace);
    if (!this.opts.parentTurnId) {
      const prompt = content
        .filter(
          (p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text' && !p.attachment,
        )
        .map((p) => p.text)
        .join('\n');
      const hook = await this.hook('UserPromptSubmit', undefined, { prompt }, signal, ch);
      if (hook.blocked) {
        ch.push({
          type: 'error',
          code: 'hook',
          message: `A UserPromptSubmit hook blocked this message: ${hook.feedback}`,
        });
        return ch.push({ type: 'done', reason: 'error' });
      }
      if (hook.output)
        content = [...content, { type: 'text', text: hook.output, attachment: 'hook context' }];
    }
    const userMessage = createMessage('user', content);
    const turnId = userMessage.id;
    let stopContinuations = 0;
    ch.push({ type: 'turn_start', turnId });
    await this.push(ch, userMessage);

    const maxTurns = this.opts.maxTurns ?? 50;
    let compactedForOverflow = false;

    for (let requestIndex = 0; ; requestIndex++) {
      if (aborted(signal)) return ch.push({ type: 'done', reason: 'aborted' });
      if (requestIndex >= maxTurns) {
        ch.push({
          type: 'error',
          code: 'max_turns',
          message: `Stopped after ${String(maxTurns)} model requests (maxTurns).`,
        });
        return ch.push({ type: 'done', reason: 'max_turns' });
      }

      // Proactive compaction near the context limit.
      const budget = budgetFor(this.opts.model);
      if (shouldCompact(budget, estimateTokens(this.opts.systemPrompt, this.messages))) {
        const n = await this.compact(signal).catch(() => 0);
        if (n > 0) ch.push({ type: 'compaction', summarizedMessages: n });
      }

      ch.push({ type: 'request_start', requestIndex });
      const result = await this.request(signal, ch, budget.reservedOutput);

      if (result.error) {
        if (result.error.code === 'context_too_long' && !compactedForOverflow && !result.emitted) {
          compactedForOverflow = true;
          const n = await this.compact(signal).catch(() => 0);
          if (n > 0) {
            ch.push({ type: 'compaction', summarizedMessages: n });
            requestIndex--;
            continue;
          }
        }
        if (result.error.code === 'aborted' || aborted(signal)) {
          await this.finishAborted(ch, result.assistant, []);
          return ch.push({ type: 'done', reason: 'aborted' });
        }
        if (result.assistant) await this.push(ch, result.assistant);
        ch.push({ type: 'error', code: result.error.code, message: result.error.message });
        return ch.push({ type: 'done', reason: 'error' });
      }

      const assistant = result.assistant ?? createMessage('assistant', []);
      assistant.usage = result.usage;
      assistant.model = modelKey(this.opts.provider.id, this.opts.model.id);
      await this.push(ch, assistant);

      const calls = assistant.content.filter((p): p is ToolCallPart => p.type === 'tool_call');
      if (calls.length === 0 || result.stop === 'max_tokens' || result.stop === 'refusal') {
        if (result.stop === 'refusal') {
          ch.push({
            type: 'error',
            code: 'refusal',
            message: 'The model declined to continue this request.',
          });
          return ch.push({ type: 'done', reason: 'refusal' });
        }
        if (result.stop === 'max_tokens') {
          if (calls.length > 0) {
            // Truncated tool input cannot be trusted; answer every call so history stays valid.
            await this.push(
              ch,
              createMessage(
                'tool',
                calls.map((c) => ({
                  type: 'tool_result' as const,
                  toolCallId: c.id,
                  toolName: c.name,
                  content:
                    'Not executed: the response hit the output token limit while writing this call.',
                  isError: true,
                })),
              ),
            );
          }
          ch.push({
            type: 'error',
            code: 'max_tokens',
            message: 'The response was cut off at the output token limit.',
          });
          return ch.push({ type: 'done', reason: 'max_tokens' });
        }
        if (!this.opts.parentTurnId && stopContinuations < MAX_STOP_CONTINUATIONS) {
          const last = this.messages.at(-1);
          const stop = await this.hook(
            'Stop',
            undefined,
            { lastMessage: last?.role === 'assistant' ? messageText(last) : '' },
            signal,
            ch,
          );
          if (stop.blocked && !aborted(signal)) {
            stopContinuations++;
            await this.push(
              ch,
              createMessage('user', `A Stop hook asked you to keep going:\n${stop.feedback}`),
            );
            continue;
          }
        }
        return ch.push({ type: 'done', reason: 'completed' });
      }

      this.subUsage = undefined;
      const results = await this.runTools(calls, turnId, signal, ch);
      const toolMessage = createMessage('tool', results);
      const sub = this.subUsage as Usage | undefined;
      if (sub) {
        // Sub-agents' tokens are billed too: record them on the results they produced.
        toolMessage.usage = sub;
        toolMessage.model = modelKey(this.opts.provider.id, this.opts.model.id);
        this.totalUsage = addUsage(this.totalUsage, sub);
        ch.push({ type: 'usage', usage: sub, total: this.totalUsage });
      }
      await this.push(ch, toolMessage);
      if (aborted(signal)) return ch.push({ type: 'done', reason: 'aborted' });
    }
  }

  private async finishAborted(
    ch: Channel<AgentEvent>,
    partial: Message | undefined,
    _calls: ToolCallPart[],
  ): Promise<void> {
    if (!partial) return;
    // Keep any streamed text; drop incomplete tool calls (they have no results).
    const content = partial.content.filter((p) => p.type === 'text' || p.type === 'reasoning');
    if (content.some((p) => p.type === 'text' && p.text.trim())) {
      await this.push(ch, { ...partial, content });
    }
  }

  private async request(
    signal: AbortSignal,
    ch: Channel<AgentEvent>,
    maxOutputTokens: number,
  ): Promise<{
    assistant: Message | undefined;
    stop: StopReason;
    usage: Usage;
    error?: ProviderError;
    emitted: boolean;
  }> {
    let text = '';
    const parts: ContentPart[] = [];
    const reasoning: ReasoningPart[] = [];
    let stop: StopReason = 'other';
    let usage: Usage = { ...EMPTY_USAGE };
    let emitted = false;
    let error: ProviderError | undefined;
    const flushText = (): void => {
      if (text) parts.push({ type: 'text', text });
      text = '';
    };
    // Plan mode only offers tools that can't change anything; the policy also denies the rest.
    const planning = this.opts.permissions.mode === 'plan';
    const stream = this.opts.provider.stream(
      {
        config: this.opts.providerConfig,
        model: this.opts.model.id,
        system: planning
          ? `${this.opts.systemPrompt}\n\n${PLAN_MODE_INSTRUCTIONS}`
          : this.opts.systemPrompt,
        messages: this.messages,
        tools: this.opts.model.supportsTools
          ? this.opts.tools
              .filter((t) => !planning || PLAN_MODE_KINDS.has(t.kind))
              .map(toToolDefinition)
          : [],
        maxOutputTokens: this.opts.maxOutputTokens ?? maxOutputTokens,
      },
      signal,
    );
    for await (const ev of stream) {
      switch (ev.type) {
        case 'text_delta':
          emitted = true;
          text += ev.text;
          ch.push(ev);
          break;
        case 'reasoning_delta':
          ch.push(ev);
          break;
        case 'reasoning':
          reasoning.push(ev.part);
          break;
        case 'tool_call_start':
          emitted = true;
          flushText();
          ch.push(ev);
          break;
        case 'tool_call_delta':
          ch.push(ev);
          break;
        case 'tool_call_end': {
          flushText();
          parts.push({ type: 'tool_call', ...ev.toolCall });
          const tool = this.opts.tools.find((t) => t.name === ev.toolCall.name);
          let description = ev.toolCall.name;
          try {
            if (tool) description = tool.describe(tool.schema.parse(ev.toolCall.input));
          } catch {
            // invalid input is reported when the tool runs
          }
          ch.push({
            type: 'tool_call',
            toolCall: ev.toolCall,
            description,
            kind: tool?.kind ?? 'unknown',
          });
          break;
        }
        case 'usage':
          usage = ev.usage;
          this.totalUsage = addUsage(this.totalUsage, ev.usage);
          ch.push({ type: 'usage', usage: ev.usage, total: this.totalUsage });
          break;
        case 'done':
          stop = ev.stopReason;
          break;
        case 'error':
          error = ev.error;
          break;
      }
    }
    flushText();
    const content: ContentPart[] = [...reasoning, ...parts];
    const assistant = content.length ? createMessage('assistant', content) : undefined;
    return { assistant, stop, usage, emitted, ...(error ? { error } : {}) };
  }

  /**
   * Whether project checks may run: they execute project code (configs, plugins), so they go
   * through the permission policy like a command. One answer covers the rest of the session.
   */
  private async checksAllowed(signal: AbortSignal, ch: Channel<AgentEvent>): Promise<boolean> {
    if (this.checksConsent) return this.checksConsent === 'allowed';
    const names = (this.opts.checks ?? []).map((c) => c.name);
    const commands = (this.opts.checks ?? []).map((c) => c.command);
    const input = { checks: names, commands };
    const check = this.opts.permissions.check(RUN_CHECKS_TOOL, input);
    if (check.decision === 'deny') return false;
    if (check.decision === 'allow') return true;
    const request: PermissionRequest = {
      toolCallId: newId('checks'),
      toolName: RUN_CHECKS_TOOL.name,
      kind: RUN_CHECKS_TOOL.kind,
      description: RUN_CHECKS_TOOL.describe(input),
      input,
      suggestedRule: RUN_CHECKS_TOOL.name,
    };
    ch.push({ type: 'permission_request', request });
    let decision: PermissionDecision;
    try {
      decision = await this.opts.requestPermission(request, signal);
    } catch {
      decision = 'deny';
    }
    await this.opts.permissions.remember(decision, request.suggestedRule);
    ch.push({
      type: 'permission_decision',
      toolCallId: request.toolCallId,
      allowed: decision !== 'deny',
      source: 'user',
      reason: decision,
    });
    this.checksConsent = decision === 'deny' ? 'denied' : 'allowed';
    return decision !== 'deny';
  }

  /** Runs hooks for an event and reports blocks and failures as `hook` events. */
  private async hook(
    event: HookEvent,
    tool: string | undefined,
    data: object,
    signal: AbortSignal,
    ch: Channel<AgentEvent>,
  ): Promise<HookOutcome> {
    if (!this.opts.hooks?.[event].length)
      return { blocked: false, feedback: '', output: '', warnings: [] };
    const outcome = await runHooks(
      this.opts.hooks,
      event,
      { cwd: this.opts.workspace.root, sessionId: this.opts.session?.id, tool, data },
      signal,
    );
    for (const w of outcome.warnings) ch.push({ type: 'hook', event, blocked: false, message: w });
    if (outcome.blocked) ch.push({ type: 'hook', event, blocked: true, message: outcome.feedback });
    return outcome;
  }

  /** Runs a sub-agent for the `task` tool and returns its final report. */
  private async runSubAgent(
    input: { prompt: string; mode: 'research' | 'general' },
    parentTurnId: string,
    signal: AbortSignal,
    onProgress: (line: string) => void,
  ): Promise<string> {
    const tools = this.opts.tools.filter(
      (t) => t.name !== 'task' && (input.mode === 'general' || SUBAGENT_RESEARCH_KINDS.has(t.kind)),
    );
    const child = new Agent({
      ...this.opts,
      systemPrompt: `${this.opts.systemPrompt}\n\n${SUBAGENT_INSTRUCTIONS}${input.mode === 'research' ? `\n${SUBAGENT_RESEARCH_NOTE}` : ''}`,
      tools,
      messages: [],
      store: undefined,
      session: undefined,
      processes: this.processes,
      parentTurnId,
      maxTurns: Math.min(this.opts.maxTurns ?? 50, 30),
      checks: input.mode === 'general' ? this.opts.checks : undefined,
    });
    // Share the session's answer about running project checks.
    child.checksConsent = this.checksConsent;
    let failure: string | undefined;
    for await (const e of child.run(input.prompt, signal)) {
      if (e.type === 'tool_call') onProgress(`→ ${e.description}`);
      else if (e.type === 'tool_result' && e.isError)
        onProgress(`  ✗ ${truncateMiddle(e.content, 160)}`);
      else if (e.type === 'error') failure = e.message;
    }
    this.checksConsent ??= child.checksConsent;
    this.subUsage = addUsage(this.subUsage ?? { ...EMPTY_USAGE }, child.totalUsage);
    const last = [...child.messages].reverse().find((m) => m.role === 'assistant');
    const report = last ? messageText(last) : '';
    if (!report.trim() && failure) throw new Error(`The sub-agent failed: ${failure}`);
    return report;
  }

  private async runTools(
    calls: ToolCallPart[],
    turnId: string,
    signal: AbortSignal,
    ch: Channel<AgentEvent>,
  ): Promise<ToolResultPart[]> {
    const results = new Map<string, ToolResultPart>();
    const result = (call: ToolCallPart, content: string, isError: boolean): ToolResultPart => ({
      type: 'tool_result',
      toolCallId: call.id,
      toolName: call.name,
      content,
      isError,
    });
    const approved: { call: ToolCallPart; tool: AnyTool; input: Record<string, unknown> }[] = [];

    // 1. Validate + permission checks, one at a time so the user sees one prompt at a time.
    for (const call of calls) {
      if (aborted(signal)) {
        results.set(call.id, result(call, CANCELLED, true));
        continue;
      }
      const tool = this.opts.tools.find((t) => t.name === call.name);
      if (!tool) {
        const r = result(
          call,
          `Unknown tool "${call.name}". Available tools: ${this.opts.tools.map((t) => t.name).join(', ')}`,
          true,
        );
        results.set(call.id, r);
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content: r.content,
          isError: true,
          durationMs: 0,
        });
        continue;
      }
      const invalidRaw = call.providerMetadata?.invalidArguments;
      const parsed = tool.schema.safeParse(call.input);
      if (typeof invalidRaw === 'string' || !parsed.success) {
        const msg =
          typeof invalidRaw === 'string'
            ? `The tool arguments were not valid JSON: ${truncateMiddle(invalidRaw, 500)}`
            : `Invalid arguments for ${tool.name}: ${parsed.error?.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') ?? ''}`;
        results.set(call.id, result(call, msg, true));
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content: msg,
          isError: true,
          durationMs: 0,
        });
        continue;
      }
      const input = parsed.data as Record<string, unknown>;
      const check = this.opts.permissions.check(tool, input);
      if (check.decision === 'deny') {
        ch.push({
          type: 'permission_decision',
          toolCallId: call.id,
          allowed: false,
          source: 'rule',
          reason: check.reason,
        });
        const msg = `Permission denied: ${check.reason}`;
        results.set(call.id, result(call, msg, true));
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content: msg,
          isError: true,
          durationMs: 0,
        });
        continue;
      }
      if (check.decision === 'ask') {
        const request: PermissionRequest = {
          toolCallId: call.id,
          toolName: tool.name,
          kind: tool.kind,
          description: tool.describe(input),
          input,
          dangerous: check.dangerous,
          suggestedRule: this.opts.permissions.suggestRule(tool, input),
        };
        ch.push({ type: 'permission_request', request });
        let decision: PermissionDecision;
        try {
          decision = await this.opts.requestPermission(request, signal);
        } catch {
          decision = 'deny';
        }
        if (aborted(signal)) {
          results.set(call.id, result(call, CANCELLED, true));
          continue;
        }
        await this.opts.permissions.remember(decision, request.suggestedRule);
        const allowed = decision !== 'deny';
        ch.push({
          type: 'permission_decision',
          toolCallId: call.id,
          allowed,
          source: 'user',
          reason: decision,
        });
        if (!allowed) {
          const msg =
            'The user denied permission for this tool call. Ask how they would like to proceed or try a different approach.';
          results.set(call.id, result(call, msg, true));
          ch.push({
            type: 'tool_result',
            toolCallId: call.id,
            toolName: call.name,
            content: msg,
            isError: true,
            durationMs: 0,
          });
          continue;
        }
      } else {
        ch.push({
          type: 'permission_decision',
          toolCallId: call.id,
          allowed: true,
          source: check.reason.startsWith('Allowed') ? 'rule' : 'mode',
          reason: check.reason,
        });
      }
      approved.push({ call, tool, input });
    }

    // 2. Execute: file edits sequentially (they may touch the same file), the rest in parallel.
    const execute = async (item: (typeof approved)[number]): Promise<void> => {
      const { call, tool, input } = item;
      const started = Date.now();
      if (aborted(signal)) {
        results.set(call.id, result(call, CANCELLED, true));
        return;
      }
      const pre = await this.hook('PreToolUse', tool.name, { input }, signal, ch);
      if (pre.blocked) {
        const msg = `Blocked by a PreToolUse hook: ${pre.feedback}`;
        results.set(call.id, result(call, msg, true));
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content: msg,
          isError: true,
          durationMs: 0,
        });
        return;
      }
      try {
        const out = await tool.execute(input, {
          workspace: this.opts.workspace,
          signal,
          onOutput: (chunk) => ch.push({ type: 'tool_output', toolCallId: call.id, chunk }),
          beforeFileChange: this.opts.checkpoints
            ? (abs) =>
                this.opts.checkpoints?.snapshot(this.opts.parentTurnId ?? turnId, abs) ??
                Promise.resolve()
            : undefined,
          subAgent: this.opts.parentTurnId
            ? undefined
            : (input, sub, onProgress) => this.runSubAgent(input, turnId, sub, onProgress),
          processes: this.processes,
          browser: this.opts.browser,
          todos: {
            get: () => this.todos,
            set: (todos) => {
              this.todos = todos;
              ch.push({ type: 'todos', todos });
            },
          },
          shellTimeoutMs: this.opts.shellTimeoutMs ?? 120_000,
        });
        if (aborted(signal) && !out.content) throw abortError();
        const wasCancelled = aborted(signal);
        let content =
          truncateMiddle(out.content, MAX_TOOL_OUTPUT_CHARS) +
          (wasCancelled ? `\n${CANCELLED}` : '');
        const isError = wasCancelled || (out.isError ?? false);
        const post = await this.hook(
          'PostToolUse',
          tool.name,
          { input, result: { content: truncateMiddle(content, 20_000), isError } },
          signal,
          ch,
        );
        if (post.blocked) content += `\n\nFeedback from a PostToolUse hook:\n${post.feedback}`;
        results.set(call.id, result(call, content, isError));
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content,
          isError,
          display: out.display,
          durationMs: Date.now() - started,
        });
      } catch (err) {
        const msg = aborted(signal) ? CANCELLED : `Error: ${errorMessage(err)}`;
        results.set(call.id, result(call, msg, true));
        ch.push({
          type: 'tool_result',
          toolCallId: call.id,
          toolName: call.name,
          content: msg,
          isError: true,
          durationMs: Date.now() - started,
        });
      }
    };
    const edits = approved.filter((a) => a.tool.kind === 'edit');
    const others = approved.filter((a) => a.tool.kind !== 'edit');
    await Promise.all([
      (async () => {
        for (const e of edits) await execute(e);
      })(),
      ...others.map(execute),
    ]);

    // 3. Project checks (type checker, linter) on the files these edits touched.
    const changed = edits.filter((e) => !results.get(e.call.id)?.isError);
    const last = changed.at(-1);
    if (last && this.opts.checks?.length && !aborted(signal)) {
      const files = [
        ...new Set(
          changed
            .map((e) => e.input.path)
            .filter((p): p is string => typeof p === 'string')
            .map((p) => path.resolve(this.opts.workspace.root, p)),
        ),
      ];
      if (await this.checksAllowed(signal, ch)) {
        const outcome = await runChecks(this.opts.checks, this.opts.workspace.root, files, signal);
        const report = formatCheckReport(outcome);
        const prev = results.get(last.call.id);
        if (report && prev && !aborted(signal)) {
          results.set(last.call.id, { ...prev, content: `${prev.content}\n\n${report}` });
          ch.push({
            type: 'checks',
            toolCallId: last.call.id,
            report,
            problems: outcome.reduce((n, r) => n + r.inEdited.length, 0),
          });
        }
      }
    }

    return calls.map((c) => results.get(c.id) ?? result(c, CANCELLED, true));
  }
}
