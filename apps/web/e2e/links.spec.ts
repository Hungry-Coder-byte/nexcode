import { expect, test, type Page } from '@playwright/test';
import { DOC_ROUTES } from './routes';

async function internalLinks(page: Page): Promise<string[]> {
  const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => (a as HTMLAnchorElement).href));
  const origin = new URL(page.url()).origin;
  return hrefs
    .map((h) => new URL(h))
    .filter((u) => u.origin === origin)
    .map((u) => u.pathname);
}

test('no internal link from the home page or docs is broken', async ({ page, request }) => {
  test.setTimeout(180_000);
  const sources = ['/', ...DOC_ROUTES.map((d) => d.path)];
  const targets = new Map<string, string>();
  for (const source of sources) {
    await page.goto(source);
    for (const path of await internalLinks(page)) if (!targets.has(path)) targets.set(path, source);
  }
  expect(targets.size).toBeGreaterThanOrEqual(15);
  const broken: string[] = [];
  for (const [path, source] of targets) {
    const res = await request.get(path, { maxRedirects: 5 });
    if (res.status() >= 400)
      broken.push(`${path} (HTTP ${String(res.status())}, linked from ${source})`);
  }
  expect(broken).toEqual([]);
});

test('in-page anchors in docs point to existing headings', async ({ page }) => {
  test.setTimeout(120_000);
  const missing: string[] = [];
  const sources = ['/', ...DOC_ROUTES.map((d) => d.path)];
  const idsByPath = new Map<string, Set<string>>();
  const idsFor = async (path: string): Promise<Set<string>> => {
    const cached = idsByPath.get(path);
    if (cached) return cached;
    await page.goto(path);
    const ids = new Set(await page.$$eval('[id]', (els) => els.map((e) => e.id)));
    idsByPath.set(path, ids);
    return ids;
  };
  const anchors: { source: string; path: string; hash: string }[] = [];
  for (const source of sources) {
    await page.goto(source);
    const origin = new URL(page.url()).origin;
    const hrefs = await page.$$eval('a[href*="#"]', (as) =>
      as.map((a) => (a as HTMLAnchorElement).href),
    );
    for (const h of hrefs) {
      const u = new URL(h);
      if (u.origin === origin && u.hash.length > 1)
        anchors.push({ source, path: u.pathname, hash: decodeURIComponent(u.hash.slice(1)) });
    }
  }
  for (const a of anchors) {
    if (!(await idsFor(a.path)).has(a.hash)) missing.push(`${a.path}#${a.hash} (from ${a.source})`);
  }
  expect(missing).toEqual([]);
});
