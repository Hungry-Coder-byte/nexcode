'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

interface PagefindResultData {
  url: string;
  excerpt: string;
  meta: { title?: string };
}

interface PagefindModule {
  init?: () => Promise<void>;
  debouncedSearch: (
    query: string,
    options?: object,
    debounceMs?: number,
  ) => Promise<{ results: { id: string; data: () => Promise<PagefindResultData> }[] } | null>;
}

interface Hit {
  id: string;
  url: string;
  title: string;
  excerpt: string;
}

/** Pagefind indexes the prerendered `.html` files; the site serves them without the extension. */
export function cleanPagefindUrl(url: string): string {
  return url.replace(/\/index\.html$/, '/').replace(/\.html$/, '') || '/';
}

let pagefindPromise: Promise<PagefindModule> | undefined;

function loadPagefind(): Promise<PagefindModule> {
  // The index is generated after `next build` into public/pagefind, so it must be loaded at
  // runtime rather than bundled.
  const url = '/pagefind/pagefind.js';
  pagefindPromise ??= (
    import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<PagefindModule>
  ).then(async (m) => {
    await m.init?.();
    return m;
  });
  return pagefindPromise;
}

/** Client-side docs search powered by Pagefind. */
export function DocsSearch() {
  const id = useId();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const latest = useRef('');

  const ensureLoaded = useCallback(() => {
    if (state !== 'idle') return;
    setState('loading');
    loadPagefind().then(
      () => setState('ready'),
      () => setState('unavailable'),
    );
  }, [state]);

  useEffect(() => {
    latest.current = query;
    if (state !== 'ready') return;
    const q = query.trim();
    if (!q) return;
    void loadPagefind()
      .then((pf) => pf.debouncedSearch(q, {}, 150))
      .then(async (search) => {
        if (!search || latest.current !== query) return;
        const data = await Promise.all(search.results.slice(0, 8).map((r) => r.data()));
        if (latest.current !== query) return;
        setHits(
          data.map((d, i) => ({
            id: search.results[i]?.id ?? d.url,
            url: cleanPagefindUrl(d.url),
            title: d.meta.title ?? cleanPagefindUrl(d.url),
            excerpt: d.excerpt,
          })),
        );
      });
  }, [query, state]);

  const shown = query.trim() ? hits : [];

  return (
    <div role="search" className="relative">
      <label htmlFor={id} className="sr-only">
        Search the docs
      </label>
      <input
        id={id}
        type="search"
        placeholder="Search docs…"
        autoComplete="off"
        value={query}
        onFocus={ensureLoaded}
        onChange={(e) => {
          ensureLoaded();
          setQuery(e.target.value);
        }}
        className="docs-search w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400"
      />
      <div aria-live="polite" className="text-sm">
        {state === 'unavailable' && query.trim() && (
          <p className="mt-2 text-slate-600 dark:text-slate-400">
            Search is available in production builds (the index is generated after{' '}
            <code>next build</code>).
          </p>
        )}
        {state === 'ready' && query.trim() && shown.length === 0 && (
          <p className="mt-2 text-slate-600 dark:text-slate-400">No results.</p>
        )}
        {shown.length > 0 && (
          <ul className="mt-2 max-h-96 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-800 dark:bg-slate-900">
            {shown.map((h) => (
              <li key={h.id}>
                <a
                  href={h.url}
                  className="block rounded-md px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="block font-medium text-slate-900 dark:text-white">
                    {h.title}
                  </span>
                  <span
                    className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400 [&_mark]:bg-indigo-100 [&_mark]:text-slate-900 dark:[&_mark]:bg-indigo-900 dark:[&_mark]:text-white"
                    dangerouslySetInnerHTML={{ __html: h.excerpt }}
                  />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
