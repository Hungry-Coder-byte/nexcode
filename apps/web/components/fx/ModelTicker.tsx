'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from './useReducedMotion';

/** A pill that types and deletes provider names in a loop: "Now running on ▍Ollama". */
export function ModelTicker({ names }: { names: string[] }) {
  const reduce = useReducedMotion();
  const [state, setState] = useState({ i: 0, n: 0, deleting: false });
  const word = names[state.i % names.length] ?? '';

  useEffect(() => {
    if (reduce || names.length === 0) return;
    let delay: number;
    let next: typeof state;
    if (!state.deleting && state.n < word.length) {
      delay = 55 + Math.random() * 45;
      next = { ...state, n: state.n + 1 };
    } else if (!state.deleting) {
      delay = 1800;
      next = { ...state, deleting: true };
    } else if (state.n > 0) {
      delay = 28;
      next = { ...state, n: state.n - 1 };
    } else {
      delay = 250;
      next = { i: (state.i + 1) % names.length, n: 0, deleting: false };
    }
    const t = setTimeout(() => setState(next), delay);
    return () => clearTimeout(t);
  }, [state, word, reduce, names.length]);

  return (
    <p className="ticker-pill mx-auto inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-white/70 px-3.5 py-1.5 text-sm text-slate-700 shadow-sm backdrop-blur dark:border-indigo-500/30 dark:bg-slate-900/60 dark:text-slate-300">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      </span>
      <span className="sr-only">Works with {names.join(', ')}</span>
      <span aria-hidden="true">
        Now running on{' '}
        <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">
          {reduce ? names.join(' · ') : word.slice(0, state.n)}
        </span>
        {!reduce && (
          <span className="agent-caret ml-px inline-block h-[1em] w-[2px] translate-y-[0.15em] bg-indigo-500" />
        )}
      </span>
    </p>
  );
}
