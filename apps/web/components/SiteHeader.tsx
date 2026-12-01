import Link from 'next/link';
import { githubRepo, githubRepoUrl } from '@/lib/site';
import { CONTAINER } from '@/lib/ui';
import { LogoIcon } from './Logo';
import { ThemeToggle } from './ThemeToggle';

const NAV = [
  { href: '/#features', label: 'Features' },
  { href: '/docs', label: 'Docs' },
  { href: '/download', label: 'Download' },
  { href: '/changelog', label: 'Changelog' },
];

const linkClass =
  'rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white';

export function SiteHeader() {
  const repo = githubRepo();
  return (
    <header className="site-header sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur dark:border-slate-800/80 dark:bg-slate-950/85">
      <div className={`${CONTAINER} flex h-16 items-center justify-between gap-4`}>
        <Link href="/" className="group flex items-center gap-2.5 rounded-md font-semibold">
          <LogoIcon className="h-8 w-8 transition-transform duration-500 group-hover:rotate-[-8deg] group-hover:scale-110" />
          <span className="text-lg tracking-tight">Nexcode</span>
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`nav-link ${linkClass}`}>
              {n.label}
            </Link>
          ))}
          {repo && (
            <a href={githubRepoUrl(repo)} className={linkClass} rel="noopener">
              GitHub
            </a>
          )}
        </nav>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <Link
            href="/download"
            className="btn-shine ml-1 hidden rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm shadow-indigo-500/30 transition hover:bg-indigo-700 hover:shadow-md hover:shadow-indigo-500/40 sm:inline-flex"
          >
            Download
          </Link>
          <details className="relative md:hidden">
            <summary className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden">
              <span className="sr-only">Menu</span>
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </summary>
            <nav
              aria-label="Mobile"
              className="absolute right-0 mt-2 flex w-48 flex-col rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className={linkClass}>
                  {n.label}
                </Link>
              ))}
              {repo && (
                <a href={githubRepoUrl(repo)} className={linkClass} rel="noopener">
                  GitHub
                </a>
              )}
            </nav>
          </details>
        </div>
      </div>
      <div aria-hidden="true" className="scroll-progress absolute inset-x-0 -bottom-px h-0.5" />
    </header>
  );
}
