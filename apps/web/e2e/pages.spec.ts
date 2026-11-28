import { expect, test } from '@playwright/test';
import { ALL_ROUTES, DOC_ROUTES } from './routes';

test.describe('every page renders', () => {
  for (const route of ALL_ROUTES) {
    test(route, async ({ page }) => {
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.locator('main#main')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Skip to content' })).toHaveCount(1);
      expect(await page.title()).toMatch(/Nexcode/);
      const description = await page.locator('meta[name="description"]').getAttribute('content');
      expect(description?.length).toBeGreaterThan(20);
      await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute(
        'content',
        /\/opengraph-image/,
      );
    });
  }
});

test('docs pages have the right heading and sidebar', async ({ page }) => {
  for (const d of DOC_ROUTES.slice(1, 4)) {
    await page.goto(d.path);
    const nav = page.getByRole('navigation', { name: 'Documentation' }).last();
    await expect(nav.getByRole('link', { name: d.title, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
});

test('home page lists providers from @nexcode/providers with coming-soon badges', async ({
  page,
}) => {
  await page.goto('/');
  const providers = page.locator('#providers');
  for (const name of ['Anthropic', 'OpenAI', 'Google Gemini', 'Ollama', 'OpenAI-compatible']) {
    await expect(providers.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expect(providers.getByText('Coming soon', { exact: true }).first()).toBeVisible();
  await expect(providers.getByRole('heading', { name: 'Mistral', exact: true })).toBeVisible();
});

test('unknown routes render the custom 404 page', async ({ page }) => {
  const res = await page.goto('/this-page-does-not-exist');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const docsRes = await page.goto('/docs/not-a-real-page');
  expect(docsRes?.status()).toBe(404);
});

test('theme toggle switches between light and dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).not.toHaveClass(/dark/);
  const toggle = page.getByRole('button', { name: /^Theme:/ });
  await toggle.click(); // system -> light
  await toggle.click(); // light -> dark
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
});

test('SEO files are served', async ({ request }) => {
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.ok()).toBe(true);
  const xml = await sitemap.text();
  expect(xml).toContain('/docs/install');
  expect(xml).toContain('/download');
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('Sitemap:');
  const og = await request.get('/opengraph-image');
  expect(og.headers()['content-type']).toContain('image/png');
  const icon = await request.get('/icon.svg');
  expect(icon.ok()).toBe(true);
});

test('docs search finds pages through Pagefind', async ({ page }) => {
  await page.goto('/docs');
  const input = page.getByRole('searchbox', { name: 'Search the docs' });
  await input.fill('Gatekeeper');
  const result = page.getByRole('search').getByRole('link').first();
  await expect(result).toBeVisible();
  await expect(result).toHaveAttribute('href', /\/docs\//);
  await result.click();
  await expect(page).toHaveURL(/\/docs\//);
});

test('revalidation endpoint requires the secret', async ({ request }) => {
  const denied = await request.post('/api/revalidate');
  expect(denied.status()).toBe(401);
  const wrong = await request.post('/api/revalidate', {
    headers: { authorization: 'Bearer wrong' },
  });
  expect(wrong.status()).toBe(401);
  const ok = await request.post('/api/revalidate', {
    headers: {
      authorization: `Bearer ${process.env.REVALIDATE_SECRET ?? 'e2e-revalidate-secret'}`,
    },
  });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toMatchObject({ ok: true, revalidated: ['/download', '/changelog'] });
});
