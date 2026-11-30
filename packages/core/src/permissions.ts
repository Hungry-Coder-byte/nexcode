import path from 'node:path';
import type { PermissionDecision, PermissionMode } from '@nexcode/shared';
import picomatch from 'picomatch';
import type { AnyTool, ToolKind } from './tools/types.js';

export interface PermissionRule {
  tool: string;
  pattern?: string | undefined;
}

/** Parses `tool` or `tool(pattern)`. */
export function parseRule(rule: string): PermissionRule {
  const m = /^\s*([A-Za-z0-9_*-]+)\s*(?:\((.*)\))?\s*$/.exec(rule);
  if (!m?.[1]) throw new Error(`Invalid permission rule: "${rule}"`);
  return { tool: m[1], pattern: m[2]?.trim() || undefined };
}

export function formatRule(rule: PermissionRule): string {
  return rule.pattern ? `${rule.tool}(${rule.pattern})` : rule.tool;
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*');
  return new RegExp(`^${escaped}$`);
}

/**
 * Splits a shell command into simple command segments at control operators.
 * Returns null when the command contains constructs we refuse to auto-approve by pattern
 * (command substitution, process substitution, backticks).
 */
export function splitShellCommand(command: string): string[] | null {
  if (/\$\(|`|<\(|>\(/.test(command)) return null;
  const segments: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? '';
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"') current += command[++i] ?? '';
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === '&&' || two === '||') {
      segments.push(current);
      current = '';
      i++;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '&') {
      segments.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments.map((s) => s.trim()).filter(Boolean);
}

interface DangerPattern {
  re: RegExp;
  reason: string;
}

const DANGEROUS: DangerPattern[] = [
  {
    re: /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(\/|~|\$HOME|\*|\.\.?)(\s|$|\/\*?)/,
    reason: 'recursive delete of a root, home or wildcard path',
  },
  {
    re: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/,
    reason: 'forced recursive delete',
  },
  { re: /\bsudo\b|\bdoas\b/, reason: 'runs with elevated privileges' },
  {
    re: /\bmkfs(\.\w+)?\b|\bfdisk\b|\bdiskutil\s+(erase|partition)/,
    reason: 'formats or partitions a disk',
  },
  { re: /\bdd\b[^\n]*\bof=\/dev\//, reason: 'writes directly to a device' },
  { re: />\s*\/dev\/(sd|disk|nvme|hd)/, reason: 'writes directly to a device' },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'fork bomb' },
  {
    re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/,
    reason: 'pipes a downloaded script into a shell',
  },
  { re: /\bchmod\s+(-R\s+)?[0-7]*777\s+\//, reason: 'makes system paths world-writable' },
  { re: /\bchown\s+-R\b[^\n]*\s\/(\s|$)/, reason: 'changes ownership of the root filesystem' },
  {
    re: /\bgit\s+push\b[^\n]*(--force\b|-f\b|--force-with-lease)/,
    reason: 'force-pushes and may overwrite remote history',
  },
  { re: /\bgit\s+reset\s+--hard\b/, reason: 'discards uncommitted changes' },
  { re: /\bgit\s+clean\s+-[a-zA-Z]*f/, reason: 'deletes untracked files' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/, reason: 'shuts down or restarts the machine' },
  { re: /\bkillall\b|\bpkill\s+-9\b/, reason: 'kills processes system-wide' },
  {
    re: /\bRemove-Item\b[^\n]*-Recurse[^\n]*-Force|\bRemove-Item\b[^\n]*-Force[^\n]*-Recurse/i,
    reason: 'forced recursive delete',
  },
  { re: /\b(rd|rmdir)\s+\/s\b|\bdel\s+\/[sfq]/i, reason: 'recursive delete' },
  { re: /\bformat\s+[a-z]:/i, reason: 'formats a drive' },
  { re: /\b(npm|pnpm|yarn)\s+publish\b/, reason: 'publishes a package' },
];

/** Returns a reason when a shell command looks destructive or irreversible. */
export function detectDangerousCommand(command: string): string | undefined {
  return DANGEROUS.find((d) => d.re.test(command))?.reason;
}

export interface PermissionCheck {
  decision: 'allow' | 'deny' | 'ask';
  reason: string;
  dangerous?: string | undefined;
}

export interface PermissionRequest {
  toolCallId: string;
  toolName: string;
  kind: ToolKind;
  description: string;
  input: Record<string, unknown>;
  /** Present when the command was flagged as dangerous. */
  dangerous?: string | undefined;
  /** Rule that "allow always" would persist. */
  suggestedRule: string;
}

export interface PermissionPolicyOptions {
  mode: PermissionMode;
  allow: string[];
  deny: string[];
  workspaceRoot: string;
  /** Persists an "allow always" rule (e.g. to .nexcode/settings.json). */
  persistRule?: ((rule: string) => Promise<void>) | undefined;
}

export class PermissionPolicy {
  mode: PermissionMode;
  private allow: PermissionRule[];
  private deny: PermissionRule[];
  private readonly sessionAllow: PermissionRule[] = [];

  constructor(private readonly opts: PermissionPolicyOptions) {
    this.mode = opts.mode;
    this.allow = opts.allow.map(parseRule);
    this.deny = opts.deny.map(parseRule);
  }

  get rules(): { allow: string[]; deny: string[] } {
    return { allow: this.allow.map(formatRule), deny: this.deny.map(formatRule) };
  }

  setRules(allow: string[], deny: string[]): void {
    this.allow = allow.map(parseRule);
    this.deny = deny.map(parseRule);
  }

  private subject(tool: AnyTool, input: Record<string, unknown>): string | undefined {
    const raw = tool.ruleSubject?.(input);
    if (raw === undefined) return undefined;
    if (tool.kind === 'edit' || (tool.kind === 'read' && tool.name !== 'shell_output')) {
      const abs = path.resolve(this.opts.workspaceRoot, raw);
      const rel = path.relative(this.opts.workspaceRoot, abs);
      return rel.split(path.sep).join('/') || '.';
    }
    return raw;
  }

  private matches(rule: PermissionRule, tool: AnyTool, subject: string | undefined): boolean {
    if (!wildcardToRegExp(rule.tool).test(tool.name)) return false;
    if (!rule.pattern) return true;
    if (subject === undefined) return false;
    if (tool.name === 'shell') return wildcardToRegExp(rule.pattern).test(subject.trim());
    if (tool.kind === 'edit' || tool.kind === 'read')
      return picomatch.isMatch(subject, rule.pattern, { dot: true });
    return wildcardToRegExp(rule.pattern).test(subject);
  }

  private matchesAny(
    rules: PermissionRule[],
    tool: AnyTool,
    input: Record<string, unknown>,
    mode: 'any' | 'all',
  ): boolean {
    const subject = this.subject(tool, input);
    if (tool.name === 'shell' && subject !== undefined) {
      const segments = splitShellCommand(subject);
      // Whole-command match first (e.g. an exact "allow always" rule).
      if (rules.some((r) => this.matches(r, tool, subject))) return true;
      if (!segments) return false;
      const test = (seg: string): boolean => rules.some((r) => this.matches(r, tool, seg));
      return mode === 'all' ? segments.length > 0 && segments.every(test) : segments.some(test);
    }
    return rules.some((r) => this.matches(r, tool, subject));
  }

  check(tool: AnyTool, input: Record<string, unknown>): PermissionCheck {
    if (this.matchesAny(this.deny, tool, input, 'any'))
      return { decision: 'deny', reason: 'Blocked by a deny rule in settings.' };
    if (tool.kind === 'meta' || tool.kind === 'read')
      return { decision: 'allow', reason: 'Read-only operation.' };
    if (this.mode === 'plan' && (tool.kind === 'edit' || tool.kind === 'execute'))
      return {
        decision: 'deny',
        reason: 'Plan mode is read-only: describe this change in your plan instead of making it.',
      };
    const dangerous =
      tool.name === 'shell' && typeof input.command === 'string'
        ? detectDangerousCommand(input.command)
        : undefined;
    if (dangerous) return { decision: 'ask', reason: 'Potentially dangerous command.', dangerous };
    const allowRules = [...this.allow, ...this.sessionAllow];
    if (this.matchesAny(allowRules, tool, input, 'all'))
      return { decision: 'allow', reason: 'Allowed by a rule.' };
    if (this.mode === 'full-auto') return { decision: 'allow', reason: 'Full-auto mode.' };
    if (this.mode === 'auto-edit' && tool.kind === 'edit')
      return { decision: 'allow', reason: 'Auto-edit mode allows file edits.' };
    return { decision: 'ask', reason: 'Requires approval.' };
  }

  suggestRule(tool: AnyTool, input: Record<string, unknown>): string {
    const subject = this.subject(tool, input);
    if (tool.name === 'shell' && subject)
      return formatRule({ tool: 'shell', pattern: subject.trim() });
    if (tool.kind === 'network' && subject)
      return formatRule({ tool: tool.name, pattern: subject });
    return tool.name;
  }

  /** Records an approval decision; "allow_always" adds (and persists) a rule. */
  async remember(decision: PermissionDecision, rule: string): Promise<void> {
    if (decision !== 'allow_always') return;
    const parsed = parseRule(rule);
    this.sessionAllow.push(parsed);
    if (!this.allow.some((r) => formatRule(r) === rule)) this.allow.push(parsed);
    await this.opts.persistRule?.(rule);
  }
}
