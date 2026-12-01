import Link from 'next/link';
import type { ReleasesResult } from '@/lib/github';
import { githubRepoUrl } from '@/lib/site';

const box =
  'spotlight-card rounded-2xl border border-slate-200 bg-slate-50 p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900/60';

/** Graceful states shared by the download and changelog pages. */
export function ReleaseStateNotice({
  result,
}: {
  result: Exclude<ReleasesResult, { status: 'ok' }> | { status: 'empty'; repoSlug: string };
}) {
  if (result.status === 'unconfigured') {
    return (
      <div className={box} data-spotlight data-testid="releases-unconfigured">
        <h2 className="text-xl font-semibold">Releases are not configured yet</h2>
        <p className="mt-2 text-slate-600 dark:text-slate-400">
          Desktop downloads appear here once this site is connected to the GitHub repository that
          publishes Nexcode releases. In the meantime you can install the CLI with npm, or follow
          the{' '}
          <Link
            href="/docs/install"
            className="font-medium text-indigo-700 underline dark:text-indigo-300"
          >
            installation guide
          </Link>
          .
        </p>
      </div>
    );
  }
  if (result.status === 'empty') {
    return (
      <div className={box} data-spotlight data-testid="releases-empty">
        <h2 className="text-xl font-semibold">No releases yet</h2>
        <p className="mt-2 text-slate-600 dark:text-slate-400">
          The first Nexcode release hasn’t been published yet. Watch{' '}
          <a
            href={`https://github.com/${result.repoSlug}/releases`}
            className="font-medium text-indigo-700 underline dark:text-indigo-300"
            rel="noopener"
          >
            the repository’s releases
          </a>{' '}
          to be notified.
        </p>
      </div>
    );
  }
  return (
    <div className={box} data-spotlight role="alert" data-testid="releases-error">
      <h2 className="text-xl font-semibold">Release information is temporarily unavailable</h2>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{result.message}</p>
      <p className="mt-2 text-slate-600 dark:text-slate-400">
        You can still find every build on{' '}
        <a
          href={`${githubRepoUrl(result.repo)}/releases`}
          className="font-medium text-indigo-700 underline dark:text-indigo-300"
          rel="noopener"
        >
          GitHub Releases
        </a>
        .
      </p>
    </div>
  );
}
