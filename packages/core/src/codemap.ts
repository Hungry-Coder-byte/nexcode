import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { listWorkspaceFiles } from './mentions.js';

/** A top-level declaration found in a source file. */
export interface CodeSymbol {
  name: string;
  kind: string;
  line: number;
  /** The declaration line, trimmed (signature without the body). */
  text: string;
}

interface FileEntry {
  path: string;
  mtimeMs: number;
  symbols: CodeSymbol[];
  /** Distinct identifiers used in the file (for reference counts). */
  idents: Set<string>;
  /** Lower-cased words of the path, symbol names and identifiers (for search). */
  pathWords: Set<string>;
  symbolWords: Set<string>;
  contentWords: Set<string>;
}

const MAX_FILES = 6_000;
const MAX_FILE_BYTES = 400_000;
const MIN_SYMBOL_LENGTH = 3;

type Rule = [kind: string, re: RegExp];

// Line-anchored patterns: each captures the symbol name in group 1.
const TS_RULES: Rule[] = [
  ['function', /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/],
  ['class', /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/],
  ['interface', /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/],
  ['type', /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/],
  ['enum', /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/],
  ['const', /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/],
  [
    'method',
    /^\s{2,4}(?:public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
  ],
];
const RULES: Record<string, Rule[]> = {
  ts: TS_RULES,
  tsx: TS_RULES,
  mts: TS_RULES,
  cts: TS_RULES,
  js: TS_RULES,
  jsx: TS_RULES,
  mjs: TS_RULES,
  cjs: TS_RULES,
  py: [
    ['class', /^class\s+([A-Za-z_]\w*)/],
    ['function', /^(?:async\s+)?def\s+([A-Za-z_]\w*)/],
    ['method', /^\s{4}(?:async\s+)?def\s+([A-Za-z_]\w*)/],
  ],
  go: [
    ['function', /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
    ['type', /^type\s+([A-Za-z_]\w*)/],
  ],
  rs: [
    ['function', /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/],
    ['type', /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type|union)\s+([A-Za-z_]\w*)/],
    ['impl', /^\s*impl(?:<[^>]*>)?\s+(?:[\w:]+\s+for\s+)?([A-Za-z_]\w*)/],
  ],
  java: [
    [
      'class',
      /^\s*(?:public\s+|private\s+|protected\s+|abstract\s+|final\s+|static\s+)*(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/,
    ],
    [
      'method',
      /^\s+(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?[\w<>[\], ?]+\s+([A-Za-z_]\w*)\s*\(/,
    ],
  ],
  kt: [
    [
      'class',
      /^\s*(?:data\s+|sealed\s+|abstract\s+|open\s+)?(?:class|interface|object)\s+([A-Za-z_]\w*)/,
    ],
    ['function', /^\s*(?:suspend\s+)?fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)/],
  ],
  cs: [
    [
      'class',
      /^\s*(?:public\s+|internal\s+|private\s+|static\s+|sealed\s+|abstract\s+|partial\s+)*(?:class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/,
    ],
    [
      'method',
      /^\s+(?:public|private|protected|internal)\s+(?:static\s+|async\s+|override\s+|virtual\s+)*[\w<>[\], ?]+\s+([A-Za-z_]\w*)\s*\(/,
    ],
  ],
  rb: [
    ['class', /^\s*(?:class|module)\s+([A-Z]\w*)/],
    ['method', /^\s*def\s+(?:self\.)?([a-z_]\w*[?!]?)/],
  ],
  php: [
    ['class', /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:public\s+|private\s+|protected\s+|static\s+)*function\s+([A-Za-z_]\w*)/],
  ],
  swift: [
    [
      'type',
      /^\s*(?:public\s+|private\s+|internal\s+|open\s+|final\s+)*(?:class|struct|enum|protocol|actor|extension)\s+([A-Za-z_]\w*)/,
    ],
    [
      'function',
      /^\s*(?:public\s+|private\s+|internal\s+|open\s+|static\s+|override\s+)*func\s+([A-Za-z_]\w*)/,
    ],
  ],
};
const IGNORED_NAMES = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'constructor',
  'function',
  'new',
]);

/** Top-level symbols of a source file (empty for unsupported languages). */
export function extractSymbols(file: string, content: string): CodeSymbol[] {
  const rules = RULES[path.extname(file).slice(1).toLowerCase()];
  if (!rules) return [];
  const out: CodeSymbol[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.length > 400) continue;
    for (const [kind, re] of rules) {
      const m = re.exec(line);
      const name = m?.[1];
      if (!name || IGNORED_NAMES.has(name)) continue;
      out.push({
        name,
        kind,
        line: i + 1,
        text: line
          .trim()
          .replace(/\s*\{\s*$/, '')
          .replace(/\s+/g, ' ')
          .slice(0, 160),
      });
      break;
    }
  }
  return out;
}

const IDENT = /[A-Za-z_$][\w$]{2,}/g;

const topLevel = (s: CodeSymbol): boolean => s.kind !== 'method' && s.kind !== 'impl';

/** 1 for an exact word, 0.6 for a shared stem ("permission" ~ "permissions"), else 0. */
function match(set: Set<string>, term: string): number {
  if (set.has(term)) return 1;
  if (term.length < 4) return 0;
  for (const w of set) if (w.length >= 4 && (w.startsWith(term) || term.startsWith(w))) return 0.6;
  return 0;
}

/** Lower-cased words of a query or identifier ("getUserToken" → get, user, token). */
export function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
}

/**
 * An outline of a workspace: files with their symbols, ranked overall by how often other files
 * reference their symbols, or by relevance to a query. Built lazily and refreshed incrementally
 * from file modification times.
 */
export class CodeMap {
  private files = new Map<string, FileEntry>();
  private building: Promise<void> | undefined;
  private builtAt = 0;

  constructor(private readonly root: string) {}

  private async refresh(signal: AbortSignal): Promise<void> {
    const list = (await listWorkspaceFiles(this.root, signal))
      .filter((f) => RULES[path.extname(f).slice(1).toLowerCase()])
      .slice(0, MAX_FILES);
    const keep = new Set(list);
    for (const p of this.files.keys()) if (!keep.has(p)) this.files.delete(p);
    for (const rel of list) {
      if (signal.aborted) return;
      const abs = path.join(this.root, rel);
      const info = await stat(abs).catch(() => undefined);
      if (!info || info.size > MAX_FILE_BYTES) {
        this.files.delete(rel);
        continue;
      }
      const prev = this.files.get(rel);
      if (prev && prev.mtimeMs === info.mtimeMs) continue;
      const content = await readFile(abs, 'utf8').catch(() => '');
      const symbols = extractSymbols(rel, content);
      const idents = new Set(content.match(IDENT) ?? []);
      this.files.set(rel, {
        path: rel,
        mtimeMs: info.mtimeMs,
        symbols,
        idents,
        pathWords: new Set(words(rel)),
        symbolWords: new Set(symbols.flatMap((s) => words(s.name))),
        contentWords: new Set([...idents].flatMap((id) => words(id))),
      });
    }
    this.builtAt = Date.now();
  }

  /** Refreshes at most every few seconds; concurrent callers share one refresh. */
  async ensure(
    signal: AbortSignal = new AbortController().signal,
    maxAgeMs = 5_000,
  ): Promise<void> {
    if (Date.now() - this.builtAt < maxAgeMs) return;
    this.building ??= this.refresh(signal).finally(() => (this.building = undefined));
    await this.building;
  }

  get size(): number {
    return this.files.size;
  }

  /**
   * How many files use each distinctive top-level symbol name. Methods and names declared in
   * several files (get, run, Props…) say little about where a symbol lives, so they don't count.
   */
  private referenceCounts(): Map<string, number> {
    const defs = new Map<string, number>();
    for (const f of this.files.values())
      for (const s of new Set(f.symbols.filter(topLevel).map((x) => x.name)))
        if (s.length >= MIN_SYMBOL_LENGTH) defs.set(s, (defs.get(s) ?? 0) + 1);
    const names = new Map<string, number>();
    for (const [name, n] of defs) if (n <= 2) names.set(name, 0);
    for (const f of this.files.values())
      for (const id of f.idents) if (names.has(id)) names.set(id, (names.get(id) ?? 0) + 1);
    return names;
  }

  /** Files ranked for `query` (or overall importance), with their symbols. */
  rank(
    query = '',
    limit = 40,
    under = '',
  ): { path: string; score: number; symbols: CodeSymbol[] }[] {
    const refs = this.referenceCounts();
    const terms = words(query);
    const prefix = under.replace(/^\.?\/?/, '').replace(/\/?$/, under && under !== '.' ? '/' : '');
    const scored: { path: string; score: number; symbols: CodeSymbol[] }[] = [];
    for (const f of this.files.values()) {
      if (prefix && !f.path.startsWith(prefix)) continue;
      // Importance: how widely this file's symbols are used elsewhere (minus its own use).
      const importance = f.symbols.reduce(
        (n, s) => n + Math.log1p(Math.max(0, (refs.get(s.name) ?? 1) - 1)),
        0,
      );
      let score = importance;
      if (terms.length) {
        let relevance = 0;
        for (const t of terms) {
          relevance += match(f.pathWords, t) * 6 + match(f.symbolWords, t) * 4;
          relevance += match(f.contentWords, t);
        }
        if (relevance === 0) continue;
        // Relevance decides; importance breaks ties between similarly relevant files.
        score = relevance * 10 + importance * 0.5;
      }
      scored.push({ path: f.path, score, symbols: f.symbols });
    }
    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return scored.slice(0, limit);
  }

  /** Text outline for the model, ~`maxChars` long. */
  render(query = '', maxChars = 12_000, under = ''): string {
    const ranked = this.rank(query, 80, under);
    const terms = new Set(words(query));
    const out: string[] = [];
    let used = 0;
    for (const f of ranked) {
      // With a query, list matching symbols first.
      const limit = terms.size ? 25 : 12;
      const symbols = terms.size
        ? [...f.symbols].sort(
            (a, b) =>
              Number(words(b.name).some((w) => terms.has(w))) -
              Number(words(a.name).some((w) => terms.has(w))),
          )
        : f.symbols.filter(topLevel);
      const lines = [
        f.path,
        ...symbols.slice(0, limit).map((s) => `  ${String(s.line)}: ${s.text}`),
      ];
      if (symbols.length > limit)
        lines.push(`  … ${String(symbols.length - limit)} more (query the file name to see them)`);
      const block = lines.join('\n');
      if (used + block.length > maxChars && out.length) break;
      out.push(block);
      used += block.length + 1;
    }
    return out.join('\n');
  }
}

const maps = new Map<string, CodeMap>();

/** Shared map per workspace root, so repeated calls reuse the index. */
export function codeMapFor(root: string): CodeMap {
  let m = maps.get(root);
  if (!m) {
    m = new CodeMap(root);
    maps.set(root, m);
  }
  return m;
}
