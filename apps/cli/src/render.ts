import chalk from 'chalk';
import { Marked } from 'marked';
import { markedTerminal } from 'marked-terminal';

let marked: Marked | undefined;
let markedWidth = 0;

/** Renders Markdown to ANSI for the terminal (syntax-highlighted code blocks). */
export function renderMarkdown(text: string, width = process.stdout.columns || 100): string {
  if (!marked || markedWidth !== width) {
    marked = new Marked();
    marked.use(markedTerminal({ reflowText: true, width: Math.max(40, width - 4), tab: 2 }));
    markedWidth = width;
  }
  const out = marked.parse(text, { async: false });
  return out.replace(/\n+$/, '');
}

/** Colorizes a unified diff: additions green, deletions red, hunks cyan. */
export function colorizeDiff(diff: string, maxLines = 80): string {
  const lines = diff
    .split('\n')
    .filter((l) => !l.startsWith('====') && l !== '\\ No newline at end of file');
  const shown = lines.slice(0, maxLines);
  const out = shown.map((l) => {
    if (l.startsWith('+++') || l.startsWith('---')) return chalk.bold(l);
    if (l.startsWith('+')) return chalk.green(l);
    if (l.startsWith('-')) return chalk.red(l);
    if (l.startsWith('@@')) return chalk.cyan(l);
    if (l.startsWith('Index:')) return chalk.dim(l);
    return chalk.dim(l);
  });
  if (lines.length > maxLines)
    out.push(chalk.dim(`… ${String(lines.length - maxLines)} more diff lines`));
  return out.join('\n');
}

export function formatTokens(n: number): string {
  if (n < 1_000) return String(n);
  if (n < 1_000_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function oneLine(text: string, max = 120): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
