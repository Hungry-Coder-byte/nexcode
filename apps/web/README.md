# @nexcode/web

The Nexcode website: marketing home page, download page, changelog, MDX documentation with
Pagefind search, and the legal pages. Next.js (App Router) + Tailwind CSS v4 + MDX.

## Configuration

All deployment-specific values come from environment variables — nothing is hardcoded.

| Variable               | Required    | Scope       | Description                                                                                                                                                                           |
| ---------------------- | ----------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL` | Production  | build       | Canonical origin, e.g. `https://nexcode.dev`. Used for metadata, canonical URLs, OpenGraph, `sitemap.xml` and `robots.txt`. Falls back to `http://localhost:3000` for local dev only. |
| `NEXCODE_GITHUB_REPO`  | Recommended | build + run | `owner/name` of the repository whose GitHub Releases hold the desktop installers. Unset → download and changelog show “Releases are not configured yet” and GitHub links are hidden.  |
| `GITHUB_TOKEN`         | Optional    | server only | Token for the GitHub API (no scopes needed for public repos). Raises the rate limit from 60 to 5,000 requests/hour. Never exposed to the browser.                                     |
| `REVALIDATE_SECRET`    | Optional    | server only | Shared secret for `POST /api/revalidate`. Unset → the endpoint returns `503`.                                                                                                         |

`NEXT_PUBLIC_SITE_URL` is inlined at build time, so set it before building.

## Scripts

```bash
pnpm --filter @nexcode/web dev         # next dev (webpack) on http://localhost:3000
pnpm --filter @nexcode/web build       # next build --webpack, then the Pagefind index
pnpm --filter @nexcode/web start       # serve the production build
pnpm --filter @nexcode/web typecheck   # tsc --noEmit
pnpm --filter @nexcode/web lint        # eslint (repo config + Next.js + React Hooks rules)
pnpm --filter @nexcode/web test        # Vitest unit tests (lib/)
pnpm --filter @nexcode/web test:e2e    # Playwright: builds, starts on :3100, runs e2e/
```

First-time e2e setup: `pnpm --filter @nexcode/web exec playwright install chromium`.

To exercise the live download page end to end, point the site at any public repository that
publishes electron-builder installers, for example:

```bash
NEXCODE_GITHUB_REPO=laurent22/joplin pnpm --filter @nexcode/web test:e2e
```

Without `NEXCODE_GITHUB_REPO` the e2e suite asserts the “not configured” state instead.

### Why webpack

The workspace packages (`@nexcode/providers`, `@nexcode/shared`) export TypeScript source with
NodeNext-style `.js` import specifiers. `next.config.ts` aliases them to their source and maps
`.js` → `.ts` with webpack’s `extensionAlias`, so the site builds from a clean checkout without
building the packages first. Turbopack has no equivalent yet, so `dev` and `build` pass
`--webpack`.

## How it works

- **Providers section** — `app/page.tsx` is a server component calling `providerSummaries()` from
  `@nexcode/providers`; coming-soon providers get a “Coming soon” badge.
- **Screenshots** — real screenshots captured from the desktop app go in `public/screenshots/*.png`,
  optionally with `public/screenshots/manifest.json` (`[{ "file": "chat.png", "alt": "…" }]`) for
  order and alt text. They’re read at build time; if there are none, the section is omitted.
- **Download / changelog** — `lib/github.ts` fetches
  `https://api.github.com/repos/$NEXCODE_GITHUB_REPO/releases` with ISR (`revalidate = 600`).
  `lib/releases.ts` keeps only `.dmg`, `.exe`, `.AppImage` and `.deb` assets (ignoring
  `latest*.yml`, `.blockmap`, `.zip`, …) and infers architectures from electron-builder file names.
  The visitor’s OS/arch is detected in the browser (`lib/platform.ts`: user agent, UA Client Hints
  `getHighEntropyValues(['architecture'])`, and the WebGL renderer on Macs) to highlight the right
  installer. Release notes are rendered from Markdown and sanitized (`lib/markdown.ts`).
- **Docs** — MDX files in `content/docs`, registered in `lib/docs.ts` (sidebar, prev/next, static
  params and sitemap all derive from it).
- **Search** — after `next build`, `pagefind --site .next/server/app --output-path public/pagefind`
  indexes the prerendered docs HTML (only elements marked `data-pagefind-body`). The search box
  loads `/pagefind/pagefind.js` on first focus. `public/pagefind/` is git-ignored.

## On-demand revalidation

The release pipeline calls this after publishing a GitHub Release so the download page and
changelog update immediately instead of within 10 minutes:

```bash
curl -fsS -X POST \
  -H "Authorization: Bearer $REVALIDATE_SECRET" \
  "$NEXT_PUBLIC_SITE_URL/api/revalidate"
# → {"ok":true,"revalidated":["/download","/changelog"],…}
```

The secret may also be sent as an `x-revalidate-secret` header. Wrong or missing secret → `401`.

## Deploying to Vercel

1. Import the repository and set **Root Directory** to `apps/web`. Vercel detects Next.js and pnpm.
2. **Build command:** `pnpm run build` (runs `next build --webpack` and then Pagefind, which writes
   `public/pagefind` before Vercel collects the output). Leave the output directory at its default.
3. **Install command:** the default `pnpm install` works (the workspace root lockfile is used).
4. **Environment variables:** `NEXT_PUBLIC_SITE_URL`, `NEXCODE_GITHUB_REPO`, and optionally
   `GITHUB_TOKEN` and `REVALIDATE_SECRET`.
5. Store the site URL and `REVALIDATE_SECRET` as secrets in the release workflow and call
   `/api/revalidate` after each release.

ISR, the revalidation route and the generated OG images work out of the box on Vercel.

## Deploying to Cloudflare Pages / Workers

The site uses ISR and a route handler, so it needs a Next.js runtime rather than a static export.
On Cloudflare use the OpenNext adapter (`@opennextjs/cloudflare`), which deploys to Workers with
static assets (Cloudflare’s recommended target for Next.js; it replaces the deprecated
`@cloudflare/next-on-pages`). The adapter is **not** a dependency of this package, so `next build`
is unaffected; add it only in the Cloudflare deployment:

1. In `apps/web`: `pnpm add -D @opennextjs/cloudflare wrangler`.
2. Add `open-next.config.ts`:

   ```ts
   import { defineCloudflareConfig } from '@opennextjs/cloudflare';
   export default defineCloudflareConfig();
   ```

3. Add `wrangler.jsonc` with `"main": ".open-next/worker.js"`,
   `"assets": { "directory": ".open-next/assets", "binding": "ASSETS" }`,
   `"compatibility_flags": ["nodejs_compat"]` and a recent `compatibility_date`.
4. **Build command:** `pnpm run build && pnpm exec opennextjs-cloudflare build --skipNextBuild`
   — the regular build produces `.next` and `public/pagefind`; OpenNext then packages them
   (including `public/`, so the search index is deployed).
5. **Deploy:** `pnpm exec opennextjs-cloudflare deploy`, or connect the repository in Cloudflare
   Workers Builds with the commands above and root directory `apps/web`.
6. Set `NEXT_PUBLIC_SITE_URL`, `NEXCODE_GITHUB_REPO`, `GITHUB_TOKEN` and `REVALIDATE_SECRET` as
   build and runtime variables (secrets via `wrangler secret put`).
7. For ISR persistence across requests, configure an OpenNext incremental cache (for example the
   R2 cache) as described in the OpenNext Cloudflare docs; without it, pages are revalidated per
   isolate.

## Accessibility and performance

Pages are server components; client JavaScript is limited to the theme toggle, the copy button,
the download picker and the docs search. The e2e suite runs axe (WCAG 2.1 A/AA + best practices)
in light and dark mode on the key pages and fails on any serious or critical violation.
