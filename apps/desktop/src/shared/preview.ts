import type { Message } from '@nexcode/shared';

export type PreviewKind = 'html' | 'image' | 'markdown' | 'document' | 'code';

/** How a file is previewed, from its extension. */
export function fileKind(file: string): PreviewKind {
  const ext = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  if (/^html?$/.test(ext)) return 'html';
  if (/^(png|jpe?g|gif|webp|avif|svg|ico)$/.test(ext)) return 'image';
  if (/^(md|markdown)$/.test(ext)) return 'markdown';
  if (ext === 'pdf') return 'document';
  return 'code';
}

export interface TurnFiles {
  /** Message after which the cards are shown (the turn's last one). */
  afterId: string;
  since: number;
  /** When the turn's last message was written. */
  until: number;
  /** Paths written or edited by file tools. */
  written: string[];
  /** Other paths named in the replies; shown if they changed during the turn. */
  mentioned: string[];
}

// A path-like word with a previewable extension, as replies write it: `out/chart.png`.
const PATH = /[\w@~./\\-]+\.(?:html?|png|jpe?g|gif|webp|avif|svg|ico|pdf|md)\b/gi;

/**
 * The files each turn produced, keyed by the message their cards follow. A turn starts at a user
 * message with typed text and ends before the next one; failed edits don't count.
 */
export function turnFiles(
  messages: readonly Message[],
  failed: (toolCallId: string) => boolean,
): Map<string, TurnFiles> {
  const out = new Map<string, TurnFiles>();
  let turn:
    { since: number; written: Set<string>; mentioned: Set<string>; last?: Message } | undefined;
  const close = (): void => {
    if (turn?.last && (turn.written.size || turn.mentioned.size))
      out.set(turn.last.id, {
        afterId: turn.last.id,
        since: turn.since,
        until: Date.parse(turn.last.createdAt) || Date.now(),
        written: [...turn.written],
        mentioned: [...turn.mentioned].filter((p) => !turn?.written.has(p)),
      });
  };
  for (const m of messages) {
    if (m.role === 'user' && !m.content.some((p) => p.type === 'tool_result')) {
      close();
      turn = { since: Date.parse(m.createdAt) || 0, written: new Set(), mentioned: new Set() };
      continue;
    }
    if (!turn) continue;
    if (m.role !== 'assistant') continue;
    turn.last = m;
    for (const p of m.content) {
      if (p.type === 'tool_call' && (p.name === 'write_file' || p.name === 'edit_file')) {
        const file = p.input.path;
        if (typeof file === 'string' && !failed(p.id)) turn.written.add(file.replace(/^\.\//, ''));
      } else if (p.type === 'text')
        for (const hit of p.text.match(PATH) ?? [])
          if (!/^https?:|^\/\//.test(hit)) turn.mentioned.add(hit.replace(/^\.\//, ''));
    }
  }
  close();
  for (const t of out.values()) t.mentioned = t.mentioned.slice(0, 20);
  return out;
}
