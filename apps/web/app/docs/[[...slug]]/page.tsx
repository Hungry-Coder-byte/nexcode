import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { DocsSearch } from '@/components/DocsSearch';
import { PageShell, revealDelay } from '@/components/fx/PageShell';
import { DOC_PAGES, DOC_SECTIONS, docHref, findDoc, neighbours, type DocPage } from '@/lib/docs';
import { pageMetadata } from '@/lib/metadata';
import { CONTAINER, PROSE } from '@/lib/ui';

type Loader = () => Promise<{ default: (props?: object) => ReactNode }>;

/** Static imports so every MDX file is compiled at build time. Keys match DocPage.file. */
const CONTENT: Record<string, Loader> = {
  index: () => import('@/content/docs/index.mdx'),
  install: () => import('@/content/docs/install.mdx'),
  quickstart: () => import('@/content/docs/quickstart.mdx'),
  docker: () => import('@/content/docs/docker.mdx'),
  providers: () => import('@/content/docs/providers.mdx'),
  'providers-anthropic': () => import('@/content/docs/providers-anthropic.mdx'),
  'providers-openai': () => import('@/content/docs/providers-openai.mdx'),
  'providers-gemini': () => import('@/content/docs/providers-gemini.mdx'),
  'providers-ollama': () => import('@/content/docs/providers-ollama.mdx'),
  'providers-openai-compatible': () => import('@/content/docs/providers-openai-compatible.mdx'),
  permissions: () => import('@/content/docs/permissions.mdx'),
  mcp: () => import('@/content/docs/mcp.mdx'),
  'nexcode-md': () => import('@/content/docs/nexcode-md.mdx'),
  cli: () => import('@/content/docs/cli.mdx'),
  settings: () => import('@/content/docs/settings.mdx'),
  troubleshooting: () => import('@/content/docs/troubleshooting.mdx'),
};

interface Props {
  params: Promise<{ slug?: string[] }>;
}

export const dynamicParams = false;

export function generateStaticParams(): { slug: string[] }[] {
  return DOC_PAGES.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = findDoc((await params).slug);
  if (!page) return {};
  return pageMetadata({
    title: page.slug.length ? page.title : 'Documentation',
    description: page.description,
    path: docHref(page),
  });
}

function Sidebar({ current }: { current: DocPage }) {
  return (
    <nav aria-label="Documentation">
      {DOC_SECTIONS.map((s) => (
        <div key={s.title} className="mb-6">
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-400">
            {s.title}
          </h2>
          <ul className="space-y-0.5">
            {s.pages.map((p) => {
              const active = p === current;
              return (
                <li key={p.file}>
                  <Link
                    href={docHref(p)}
                    aria-current={active ? 'page' : undefined}
                    className={`docs-link block rounded-md px-3 py-1.5 text-sm ${
                      active
                        ? 'bg-indigo-50 font-medium text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                    }`}
                  >
                    {p.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default async function DocsPage({ params }: Props) {
  const page = findDoc((await params).slug);
  const load = page ? CONTENT[page.file] : undefined;
  if (!page || !load) notFound();
  const { default: Content } = await load();
  const { prev, next } = neighbours(page);

  return (
    <PageShell>
      <div className={`${CONTAINER} py-10 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10`}>
        <aside
          data-intro
          className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto"
        >
          <div className="mb-6">
            <DocsSearch />
          </div>
          <details className="mb-8 rounded-lg border border-slate-200 lg:hidden dark:border-slate-800">
            <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium">
              Docs menu · {page.title}
            </summary>
            <div className="px-2 pt-2 pb-1">
              <Sidebar current={page} />
            </div>
          </details>
          <div className="hidden lg:block">
            <Sidebar current={page} />
          </div>
        </aside>
        <div key={page.file} data-intro style={revealDelay(1)} className="min-w-0">
          <article className={PROSE} data-pagefind-body>
            <Content />
          </article>
          <nav
            aria-label="Previous and next pages"
            className="mt-12 grid gap-4 border-t border-slate-200 pt-6 sm:grid-cols-2 dark:border-slate-800"
          >
            {prev ? (
              <Link
                href={docHref(prev)}
                data-spotlight
                className="spotlight-card group rounded-lg border border-slate-200 bg-white p-4 hover:-translate-y-0.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="block text-xs text-slate-600 dark:text-slate-400">Previous</span>
                <span className="font-medium">
                  <span
                    aria-hidden="true"
                    className="mr-1 inline-block transition-transform group-hover:-translate-x-1"
                  >
                    ←
                  </span>
                  {prev.title}
                </span>
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link
                href={docHref(next)}
                data-spotlight
                className="spotlight-card group rounded-lg border border-slate-200 bg-white p-4 text-right hover:-translate-y-0.5 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="block text-xs text-slate-600 dark:text-slate-400">Next</span>
                <span className="font-medium">
                  {next.title}
                  <span
                    aria-hidden="true"
                    className="ml-1 inline-block transition-transform group-hover:translate-x-1"
                  >
                    →
                  </span>
                </span>
              </Link>
            )}
          </nav>
        </div>
      </div>
    </PageShell>
  );
}
