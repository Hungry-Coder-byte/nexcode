'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useReducedMotion } from './useReducedMotion';

type DiffLine = { t: '+' | '-' | ' '; s: string };

type Step =
  | { kind: 'prompt'; text: string }
  | { kind: 'thinking'; label: string }
  | { kind: 'tool'; name: string; arg: string; result: string }
  | { kind: 'say'; text: string }
  | { kind: 'diff'; file: string; lines: DiffLine[] }
  | { kind: 'permission'; call: string };

/** An illustrative session using Nexcode's real tool names and permission flow. */
const SCRIPT: Step[] = [
  { kind: 'prompt', text: 'Add rate limiting to POST /login and make sure the tests pass' },
  { kind: 'thinking', label: 'Thought for 2s' },
  { kind: 'tool', name: 'read_file', arg: 'src/routes/login.ts', result: '84 lines' },
  { kind: 'tool', name: 'grep', arg: '"rateLimit" src/', result: '2 matches in src/lib/limits.ts' },
  {
    kind: 'say',
    text: "There's already a sliding-window limiter in src/lib/limits.ts — I'll reuse it, keyed by client IP.",
  },
  {
    kind: 'diff',
    file: 'src/routes/login.ts',
    lines: [
      { t: ' ', s: "import { verify } from '../auth';" },
      { t: '+', s: "import { rateLimit } from '../lib/limits';" },
      { t: ' ', s: '' },
      { t: '-', s: "router.post('/login', async (req, res) => {" },
      { t: '+', s: 'const limiter = rateLimit({ window: 60_000, max: 5 });' },
      { t: '+', s: "router.post('/login', limiter, async (req, res) => {" },
    ],
  },
  { kind: 'permission', call: 'shell(npm test)' },
  { kind: 'tool', name: 'shell', arg: 'npm test', result: '42 passed, 0 failed' },
  {
    kind: 'say',
    text: 'Done. Login is limited to 5 attempts per minute per IP and all 42 tests pass. Run /undo to roll this turn back.',
  },
];

function units(s: Step): number {
  switch (s.kind) {
    case 'prompt':
      return s.text.length;
    case 'say':
      return s.text.split(' ').length;
    case 'diff':
      return s.lines.length;
    default:
      return 2;
  }
}

function unitDelay(s: Step, tick: number): number {
  switch (s.kind) {
    case 'prompt':
      return 26 + Math.random() * 40;
    case 'say':
      return 45 + Math.random() * 55;
    case 'diff':
      return 140;
    case 'thinking':
      return tick === 0 ? 300 : 1400;
    case 'tool':
      return tick === 0 ? 200 : 850;
    case 'permission':
      return tick === 0 ? 1100 : 650;
  }
}

const GAP: Record<Step['kind'], number> = {
  prompt: 450,
  thinking: 150,
  tool: 250,
  say: 350,
  diff: 400,
  permission: 250,
};

function Caret() {
  return (
    <span className="agent-caret ml-0.5 inline-block h-[1.05em] w-[0.5em] translate-y-[0.15em] bg-cyan-300" />
  );
}

function Spinner() {
  return (
    <span className="inline-block w-3 text-cyan-300">
      <span className="agent-spinner inline-block">◐</span>
    </span>
  );
}

function renderStep(s: Step, n: number, active: boolean, done: boolean): ReactNode {
  switch (s.kind) {
    case 'prompt':
      return (
        <div className="flex gap-2 text-white">
          <span className="text-cyan-300">›</span>
          <span>
            {s.text.slice(0, n)}
            {active && !done && <Caret />}
          </span>
        </div>
      );
    case 'thinking':
      return done ? (
        <div className="text-slate-500">✻ {s.label}</div>
      ) : (
        <div className="agent-shimmer w-fit">✻ Thinking…</div>
      );
    case 'tool':
      return (
        <div>
          <div className="flex gap-2">
            {done || n >= 2 ? <span className="text-emerald-400">●</span> : <Spinner />}
            <span>
              <span className="font-semibold text-indigo-300">{s.name}</span>{' '}
              <span className="text-slate-300">{s.arg}</span>
            </span>
          </div>
          {(done || n >= 2) && <div className="agent-pop pl-5 text-slate-400">⎿ {s.result}</div>}
        </div>
      );
    case 'say': {
      const words = s.text.split(' ');
      return (
        <div className="text-slate-200">
          <span className="mr-2 text-violet-300">◆</span>
          {done ? s.text : words.slice(0, n).join(' ')}
          {active && !done && <Caret />}
        </div>
      );
    }
    case 'diff': {
      const lines = done ? s.lines : s.lines.slice(0, n);
      return (
        <div className="overflow-hidden rounded-md border border-slate-700/70">
          <div className="flex items-center gap-2 border-b border-slate-700/70 bg-slate-800/60 px-3 py-1 text-slate-300">
            <span className="text-emerald-400">●</span>
            <span className="font-semibold text-indigo-300">edit_file</span> {s.file}
          </div>
          <div className="py-1">
            {lines.map((l, i) => (
              <div
                key={i}
                className={`agent-pop px-3 whitespace-pre ${
                  l.t === '+'
                    ? 'bg-emerald-500/10 text-emerald-300'
                    : l.t === '-'
                      ? 'bg-rose-500/10 text-rose-300'
                      : 'text-slate-400'
                }`}
              >
                <span className="mr-3 select-none opacity-70">{l.t}</span>
                {l.s}
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'permission':
      return done ? (
        <div className="text-slate-400">
          <span className="text-emerald-400">✓</span> Allowed {s.call} once
        </div>
      ) : (
        <div className="agent-pop rounded-md border border-amber-400/50 bg-amber-400/5 px-3 py-2">
          <div className="text-amber-200">Allow {s.call}?</div>
          <div className="mt-1 flex gap-4 text-slate-300">
            <span className={n >= 1 ? 'rounded bg-amber-300 px-1.5 text-slate-950' : 'px-1.5'}>
              Yes, once
            </span>
            <span className="px-1.5">Always</span>
            <span className="px-1.5">No</span>
          </div>
        </div>
      );
  }
}

/**
 * The hero's animated terminal: an AI agent session that types, thinks, calls tools, shows a diff,
 * asks for permission and streams its answer — then loops. Static (fully rendered) for reduced
 * motion, paused while off-screen. Decorative: the content is hidden from assistive tech and
 * summarised by the figure caption.
 */
export function AgentDemo() {
  const reduce = useReducedMotion();
  const [pos, setPos] = useState({ step: 0, tick: 0, cycle: 0 });
  const [visible, setVisible] = useState(true);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduce || !visible) return;
    const s = SCRIPT[pos.step];
    let delay: number;
    let next: typeof pos;
    if (!s) {
      delay = 5200;
      next = { step: 0, tick: 0, cycle: pos.cycle + 1 };
    } else if (pos.tick >= units(s)) {
      delay = GAP[s.kind];
      next = { ...pos, step: pos.step + 1, tick: 0 };
    } else {
      delay = unitDelay(s, pos.tick);
      next = { ...pos, tick: pos.tick + 1 };
    }
    const t = setTimeout(() => setPos(next), pos.step === 0 && pos.tick === 0 ? 700 : delay);
    return () => clearTimeout(t);
  }, [pos, reduce, visible]);

  const shown = reduce ? SCRIPT.length : Math.min(pos.step + 1, SCRIPT.length);
  const working = !reduce && pos.step < SCRIPT.length && pos.step > 0;

  return (
    <figure ref={ref} className="agent-frame relative mx-auto w-full max-w-3xl">
      <div
        aria-hidden="true"
        className="agent-glow pointer-events-none absolute -inset-6 -z-10 rounded-[2rem] opacity-70 blur-2xl"
      />
      <div
        aria-hidden="true"
        className="relative overflow-hidden rounded-2xl border border-slate-700/60 bg-slate-950/95 text-left font-mono text-[12.5px] leading-relaxed text-slate-300 shadow-2xl shadow-indigo-900/30 ring-1 ring-white/5 sm:text-[13px]"
      >
        <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/80 px-4 py-2.5">
          <span className="h-3 w-3 rounded-full bg-rose-400/80" />
          <span className="h-3 w-3 rounded-full bg-amber-300/80" />
          <span className="h-3 w-3 rounded-full bg-emerald-400/80" />
          <span className="ml-3 truncate text-xs text-slate-400">nexcode — ~/projects/api</span>
          <span className="ml-auto flex items-center gap-1.5 rounded-full border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400">
            <span
              className={`h-1.5 w-1.5 rounded-full ${working ? 'agent-live bg-cyan-300' : 'bg-emerald-400'}`}
            />
            {working ? 'working' : 'ready'}
          </span>
        </div>
        <div className="agent-scroll flex h-[24rem] flex-col justify-end overflow-hidden px-4 py-4 sm:h-[25rem] sm:px-5">
          <div key={pos.cycle} className="agent-cycle space-y-3">
            {SCRIPT.slice(0, shown).map((s, i) => {
              const done = reduce || i < pos.step;
              const active = !reduce && i === pos.step;
              return <div key={i}>{renderStep(s, active ? pos.tick : units(s), active, done)}</div>;
            })}
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-slate-800 px-4 py-2 text-[11px] text-slate-500">
          <span>ask mode · every edit and command needs approval</span>
          <span className="hidden sm:inline">/undo · /model · /provider</span>
        </div>
      </div>
      <figcaption className="sr-only">
        Example Nexcode session: the agent reads a file, searches the codebase, edits a route, asks
        permission to run the tests, runs them and reports the result.
      </figcaption>
    </figure>
  );
}
