import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Message, ModelInfo } from '@nexcode/shared';
import { PROJECT_INSTRUCTIONS_FILE, messageText, truncateMiddle } from '@nexcode/shared';
import { estimateRequestTokens } from '@nexcode/providers';
import { runRipgrep } from './tools/fs-tools.js';

const execFileAsync = promisify(execFile);

export async function gitStatus(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['status', '--short', '--branch'], {
      cwd,
      timeout: 5_000,
      maxBuffer: 1024 * 1024,
    });
    const lines = stdout.trim().split('\n');
    const shown = lines.slice(0, 50);
    if (lines.length > 50) shown.push(`… ${String(lines.length - 50)} more changed files`);
    return shown.join('\n');
  } catch {
    return undefined;
  }
}

/** Instruction files read from the workspace root, in order: Nexcode's own, then the shared one. */
export const INSTRUCTION_FILES = [PROJECT_INSTRUCTIONS_FILE, 'AGENTS.md'] as const;
const MAX_INSTRUCTIONS_CHARS = 40_000;
const MAX_NESTED_AGENTS_FILES = 30;

/**
 * Project instructions for the system prompt: `NEXCODE.md` and `AGENTS.md` from the workspace
 * root (each under its own heading), plus a list of `AGENTS.md` files in subfolders, which by
 * the AGENTS.md convention apply to their own folder. About 40,000 characters in total.
 */
export async function readProjectInstructions(root: string): Promise<string | undefined> {
  const parts: string[] = [];
  for (const file of INSTRUCTION_FILES) {
    const text = await readFile(path.join(root, file), 'utf8').catch(() => '');
    if (text.trim()) parts.push(`## ${file}\n${text.trim()}`);
  }
  const nested = (
    await runRipgrep(
      ['--files', '--hidden', '--glob', '!.git', '--glob', '**/AGENTS.md', '--path-separator', '/'],
      root,
      new AbortController().signal,
    ).catch(() => ({ stdout: '' }))
  ).stdout
    .split('\n')
    .map((f) => f.replace(/^\.\//, ''))
    .filter((f) => f && f !== 'AGENTS.md')
    .sort();
  if (nested.length) {
    const shown = nested.slice(0, MAX_NESTED_AGENTS_FILES);
    const more =
      nested.length > shown.length ? `\n- … ${String(nested.length - shown.length)} more` : '';
    parts.push(
      `## Folder-specific AGENTS.md files\nEach applies to files in its folder and below, taking precedence over the files above for that folder. Read the matching one with read_file before changing files there.\n${shown.map((f) => `- ${f}`).join('\n')}${more}`,
    );
  }
  return truncateMiddle(parts.join('\n\n'), MAX_INSTRUCTIONS_CHARS) || undefined;
}

export interface SystemPromptInput {
  cwd: string;
  shell: string;
  platform?: NodeJS.Platform;
  date?: Date;
  gitStatus?: string | undefined;
  instructions?: string | undefined;
  extra?: string | undefined;
}

const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
};

export function buildSystemPrompt(input: SystemPromptInput): string {
  const platform = input.platform ?? process.platform;
  const date = (input.date ?? new Date()).toISOString().slice(0, 10);
  const sections = [
    `You are Nexcode, an expert software engineering agent working inside the user's project. You read and modify code, run commands, and verify your work using the tools provided.`,
    `# Working rules
- Investigate before changing code: read the relevant files and search the codebase. In a large or unfamiliar codebase, start with code_map to find where things live.
- Make focused changes that match the existing style. Prefer edit_file for targeted edits.
- After making changes, verify them (build, typecheck, run tests) when the project supports it.
- Use todo_write to plan and track multi-step tasks.
- Never invent file contents or command results; use tools to find out.
- Paths may be relative to the workspace root. Do not access files outside the workspace unless the user asks.
- Be concise. When finished, summarize what you changed and how you verified it.`,
    `# Environment
- Operating system: ${PLATFORM_NAMES[platform] ?? platform} (${os.arch()})
- Shell: ${input.shell}
- Workspace root: ${input.cwd}
- Today's date: ${date}`,
  ];
  if (input.gitStatus) sections.push(`# Git status (at session start)\n${input.gitStatus}`);
  if (input.instructions)
    sections.push(
      `# Project instructions\nFollow these instructions from the repository:\n\n${input.instructions}`,
    );
  if (input.extra) sections.push(input.extra);
  return sections.join('\n\n');
}

export interface TokenBudget {
  contextWindow: number;
  /** Tokens reserved for the model's response. */
  reservedOutput: number;
  /** Fraction of the usable window at which compaction kicks in. */
  compactAt: number;
}

export function budgetFor(
  model: Pick<ModelInfo, 'contextWindow' | 'maxOutputTokens'>,
): TokenBudget {
  const reservedOutput = Math.min(
    model.maxOutputTokens ?? 16_000,
    Math.floor(model.contextWindow / 4),
    32_000,
  );
  return { contextWindow: model.contextWindow, reservedOutput, compactAt: 0.8 };
}

export function shouldCompact(budget: TokenBudget, estimatedInputTokens: number): boolean {
  const usable = budget.contextWindow - budget.reservedOutput;
  return estimatedInputTokens > usable * budget.compactAt;
}

/**
 * Chooses where to split history for compaction: everything before the returned index is
 * summarized. The split lands on a user message so tool calls/results stay paired.
 */
export function compactionSplit(messages: Message[], keepRecent = 6): number {
  if (messages.length <= keepRecent + 1) return 0;
  for (let i = messages.length - keepRecent; i > 0; i--) {
    const m = messages[i];
    if (m?.role === 'user' && !m.content.some((p) => p.type === 'tool_result')) return i;
  }
  return 0;
}

/** Plain-text transcript of messages, used as the input for summarization. */
export function transcriptForSummary(messages: Message[]): string {
  return messages
    .map((m) => {
      const parts = m.content.map((p) => {
        switch (p.type) {
          case 'text':
            return p.text;
          case 'image':
            return '[image]';
          case 'reasoning':
            return '';
          case 'tool_call':
            return `[tool call ${p.name} ${truncateMiddle(JSON.stringify(p.input), 1_500)}]`;
          case 'tool_result':
            return `[tool result ${p.toolName}${p.isError ? ' (error)' : ''}: ${truncateMiddle(p.content, 2_000)}]`;
        }
      });
      return `${m.isSummary ? 'SUMMARY' : m.role.toUpperCase()}: ${parts.filter(Boolean).join('\n')}`;
    })
    .join('\n\n');
}

/** Added to the system prompt while the session is in plan mode. */
export const PLAN_MODE_INSTRUCTIONS = `# Plan mode
You are in plan mode: the user wants a plan before any change is made. You can only use read-only tools; editing files and running commands are switched off until the user approves.
- Investigate first: read the relevant files and search the codebase so the plan rests on facts.
- Then reply with a concise plan: a short summary of the approach, a numbered list of concrete steps naming the files and functions to change, and how the result will be verified (tests, build, manual checks). Call out risks and open questions.
- Do not write the full code. Do not claim that anything has been changed.`;

export const SUMMARY_INSTRUCTIONS = `Summarize the conversation so far so that work can continue without the original messages. Include: the user's goals and constraints, decisions made, files read or changed (with paths), commands run and their outcomes, the current state of the task, and remaining next steps. Be specific and factual. Output only the summary.`;

export function estimateTokens(system: string, messages: Message[]): number {
  return estimateRequestTokens({ system, messages });
}

export function lastUserText(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === 'user') return messageText(m);
  }
  return '';
}
