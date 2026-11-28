import { ReleaseStateNotice } from '@/components/ReleaseStates';
import { getReleases } from '@/lib/github';
import { renderMarkdown } from '@/lib/markdown';
import { pageMetadata } from '@/lib/metadata';
import { formatDate } from '@/lib/releases';
import { CONTAINER, PROSE } from '@/lib/ui';

export const revalidate = 600;

export const metadata = pageMetadata({
  title: 'Changelog',
  description: 'Release notes for every Nexcode version, straight from GitHub Releases.',
  path: '/changelog',
});

export default async function ChangelogPage() {
  const result = await getReleases();
  const releases =
    result.status === 'ok'
      ? await Promise.all(
          result.releases.map(async (r) => ({ ...r, html: await renderMarkdown(r.body) })),
        )
      : [];

  return (
    <div className={`${CONTAINER} max-w-4xl py-16`}>
      <h1 className="text-4xl font-bold tracking-tight">Changelog</h1>
      <p className="mt-4 text-lg text-slate-600 dark:text-slate-400">
        What changed in each Nexcode release.
      </p>
      <div className="mt-10">
        {result.status !== 'ok' ? (
          <ReleaseStateNotice result={result} />
        ) : releases.length === 0 ? (
          <ReleaseStateNotice result={{ status: 'empty', repoSlug: result.repo.slug }} />
        ) : (
          <ol className="space-y-12">
            {releases.map((r) => (
              <li key={r.id}>
                <article
                  aria-labelledby={`release-${String(r.id)}`}
                  className="border-l-2 border-indigo-200 pl-6 dark:border-indigo-900"
                >
                  <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2
                      id={`release-${String(r.id)}`}
                      className="text-2xl font-bold tracking-tight"
                    >
                      <a href={r.htmlUrl} className="hover:underline" rel="noopener">
                        {r.name}
                      </a>
                    </h2>
                    {r.prerelease && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                        Pre-release
                      </span>
                    )}
                    <time
                      dateTime={r.publishedAt}
                      className="text-sm text-slate-600 dark:text-slate-400"
                    >
                      {formatDate(r.publishedAt)}
                    </time>
                  </header>
                  {r.html ? (
                    <div className={`${PROSE} mt-4`} dangerouslySetInnerHTML={{ __html: r.html }} />
                  ) : (
                    <p className="mt-4 text-slate-600 dark:text-slate-400">No release notes.</p>
                  )}
                </article>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
