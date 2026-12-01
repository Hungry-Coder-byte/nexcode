import Link from 'next/link';
import type { CSSProperties } from 'react';
import { CopyCommand } from '@/components/CopyCommand';
import { NeuralField } from '@/components/fx/NeuralField';
import { DownloadPicker } from '@/components/DownloadPicker';
import { ReleaseStateNotice } from '@/components/ReleaseStates';
import { getReleases } from '@/lib/github';
import { renderMarkdown } from '@/lib/markdown';
import { pageMetadata } from '@/lib/metadata';
import { formatDate, pickFeaturedRelease } from '@/lib/releases';
import { CLI_INSTALL_COMMAND } from '@/lib/site';
import { CONTAINER, PROSE } from '@/lib/ui';

/** Release data is refreshed at most every 10 minutes (ISR), or on demand via /api/revalidate. */
export const revalidate = 600;

export const metadata = pageMetadata({
  title: 'Download',
  description:
    'Download Nexcode for macOS (Apple silicon and Intel), Windows and Linux (AppImage and .deb), or install the nexcode CLI with npm.',
  path: '/download',
});

/** Stagger delay for `data-intro` / `data-reveal`, in ms. */
function delay(i: number, step = 80): CSSProperties {
  return { '--reveal-delay': i * step } as CSSProperties;
}

export default async function DownloadPage() {
  const result = await getReleases();
  const featured = result.status === 'ok' ? pickFeaturedRelease(result.releases) : undefined;
  const notes = featured ? await renderMarkdown(featured.body) : '';

  return (
    <div data-spotlight className="relative overflow-hidden">
      <div
        aria-hidden="true"
        className="hero-grid pointer-events-none absolute inset-x-0 top-0 h-[36rem]"
      />
      <div
        aria-hidden="true"
        className="aurora-a brand-gradient pointer-events-none absolute -top-56 left-[5%] h-[28rem] w-[28rem] rounded-full opacity-15 blur-3xl dark:opacity-25"
      />
      <div
        aria-hidden="true"
        className="aurora-b pointer-events-none absolute -top-40 right-[0%] h-[24rem] w-[24rem] rounded-full bg-violet-500 opacity-10 blur-3xl dark:opacity-20"
      />
      <NeuralField className="pointer-events-none absolute inset-x-0 top-0 h-[32rem] w-full opacity-70 [mask-image:linear-gradient(to_bottom,#000_40%,transparent)]" />
      <div aria-hidden="true" className="hero-cursor-glow pointer-events-none absolute inset-0" />
      <div className={`${CONTAINER} relative py-16 sm:py-20`}>
        <header className="max-w-3xl">
          <h1 data-intro className="text-4xl font-bold tracking-tight sm:text-5xl">
            Download <span className="brand-gradient-text">Nexcode</span>
          </h1>
          <p
            data-intro
            style={delay(1)}
            className="mt-4 text-lg text-slate-600 dark:text-slate-400"
          >
            The desktop app for macOS, Windows and Linux, and the <code>nexcode</code> CLI for your
            terminal.
          </p>
        </header>

        <div data-intro style={delay(2)} className="mt-10">
          {result.status !== 'ok' ? (
            <ReleaseStateNotice result={result} />
          ) : !featured ? (
            <ReleaseStateNotice result={{ status: 'empty', repoSlug: result.repo.slug }} />
          ) : (
            <>
              <p
                className="mb-4 text-sm text-slate-600 dark:text-slate-400"
                data-testid="release-version"
              >
                Version{' '}
                <strong className="text-slate-900 dark:text-white">{featured.version}</strong>
                {featured.prerelease && (
                  <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                    Pre-release
                  </span>
                )}{' '}
                · released{' '}
                <time dateTime={featured.publishedAt}>{formatDate(featured.publishedAt)}</time>
              </p>
              {featured.installers.length > 0 ? (
                <DownloadPicker installers={featured.installers} version={featured.version} />
              ) : (
                <p className="rounded-xl border border-slate-200 p-5 text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  This release has no desktop installers attached.{' '}
                  <a
                    href={featured.htmlUrl}
                    className="font-medium text-indigo-700 underline dark:text-indigo-300"
                    rel="noopener"
                  >
                    View it on GitHub
                  </a>
                  .
                </p>
              )}
              <p className="mt-6 text-sm text-slate-600 dark:text-slate-400">
                First launch blocked by Gatekeeper or SmartScreen? See{' '}
                <Link
                  href="/docs/install"
                  className="font-medium text-indigo-700 underline dark:text-indigo-300"
                >
                  the installation guide
                </Link>
                . Looking for older versions? See the{' '}
                <Link
                  href="/changelog"
                  className="font-medium text-indigo-700 underline dark:text-indigo-300"
                >
                  changelog
                </Link>{' '}
                or{' '}
                <a
                  href={featured.htmlUrl}
                  className="font-medium text-indigo-700 underline dark:text-indigo-300"
                  rel="noopener"
                >
                  this release on GitHub
                </a>
                .
              </p>
            </>
          )}
        </div>

        <section aria-labelledby="cli-title" className="mt-16 grid gap-8 lg:grid-cols-2">
          <div data-reveal>
            <h2 id="cli-title" className="text-2xl font-bold tracking-tight">
              Install the CLI
            </h2>
            <p className="mt-3 text-slate-600 dark:text-slate-400">
              The <code>nexcode</code> command runs the same agent in your terminal, with an
              interactive UI and a one-shot <code>-p</code> mode for scripts. Requires Node.js 22.12
              or newer.
            </p>
            <div className="mt-5 max-w-md">
              <CopyCommand command={CLI_INSTALL_COMMAND} />
            </div>
            <p className="mt-4 text-sm">
              <Link
                href="/docs/cli"
                className="font-medium text-indigo-700 underline dark:text-indigo-300"
              >
                CLI reference →
              </Link>
            </p>
          </div>
          {featured && notes && (
            <div data-reveal style={delay(1, 120)}>
              <h2 className="text-2xl font-bold tracking-tight">
                What’s new in {featured.version}
              </h2>
              <div
                className={`${PROSE} mt-4 max-h-[28rem] overflow-y-auto rounded-xl border border-slate-200 p-5 text-sm dark:border-slate-800`}
                tabIndex={0}
                role="region"
                aria-label={`Release notes for ${featured.version}`}
                dangerouslySetInnerHTML={{ __html: notes }}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
