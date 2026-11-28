import Link from 'next/link';
import { githubRepo, githubRepoUrl } from '@/lib/site';
import { CONTAINER } from '@/lib/ui';
import { LogoIcon } from './Logo';

const linkClass =
  'text-sm text-slate-600 hover:text-slate-900 hover:underline dark:text-slate-400 dark:hover:text-white';

export function SiteFooter() {
  const repo = githubRepo();
  const columns: { title: string; links: { href: string; label: string; external?: boolean }[] }[] =
    [
      {
        title: 'Product',
        links: [
          { href: '/download', label: 'Download' },
          { href: '/changelog', label: 'Changelog' },
          { href: '/#providers', label: 'Providers' },
          { href: '/#faq', label: 'FAQ' },
        ],
      },
      {
        title: 'Docs',
        links: [
          { href: '/docs/install', label: 'Install' },
          { href: '/docs/quickstart', label: 'Quickstart' },
          { href: '/docs/cli', label: 'CLI reference' },
          { href: '/docs/troubleshooting', label: 'Troubleshooting' },
        ],
      },
      {
        title: 'Legal',
        links: [
          { href: '/privacy', label: 'Privacy Policy' },
          { href: '/terms', label: 'Terms of Service' },
          ...(repo
            ? [{ href: `${githubRepoUrl(repo)}/issues`, label: 'Report an issue', external: true }]
            : []),
        ],
      },
    ];
  return (
    <footer className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/40">
      <div className={`${CONTAINER} grid gap-10 py-12 md:grid-cols-4`}>
        <div>
          <Link href="/" className="inline-flex items-center gap-2 rounded-md font-semibold">
            <LogoIcon className="h-7 w-7" />
            Nexcode
          </Link>
          <p className="mt-3 max-w-xs text-sm text-slate-600 dark:text-slate-400">
            A multi-provider AI coding agent for your desktop and terminal. Your keys stay in your
            OS keychain.
          </p>
        </div>
        {columns.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{c.title}</h2>
            <ul className="mt-3 space-y-2">
              {c.links.map((l) => (
                <li key={l.href}>
                  {l.external ? (
                    <a href={l.href} className={linkClass} rel="noopener">
                      {l.label}
                    </a>
                  ) : (
                    <Link href={l.href} className={linkClass}>
                      {l.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={`${CONTAINER} border-t border-slate-200 py-6 dark:border-slate-800`}>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Nexcode is open source under the MIT License. Model providers’ names are trademarks of
          their respective owners.
        </p>
      </div>
    </footer>
  );
}
