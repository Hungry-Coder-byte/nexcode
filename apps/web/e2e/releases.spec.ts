import { expect, test } from '@playwright/test';
import { repoConfigured } from './routes';

test.describe('download page with a configured repository', () => {
  test.skip(!repoConfigured, 'NEXCODE_GITHUB_REPO is not set');

  test('shows the live release version and installer links', async ({ page }) => {
    await page.goto('/download');
    const version = page.getByTestId('release-version');
    await expect(version).toBeVisible();
    await expect(version).toContainText(/Version \S*\d+\.\d+/);
    const installers = page.locator('a[data-os]');
    expect(await installers.count()).toBeGreaterThan(0);
    const href = await installers.first().getAttribute('href');
    expect(href).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//);
    expect(href).toMatch(/\.(dmg|exe|appimage|deb)$/i);
    for (const h of await installers.evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
      expect(h).not.toMatch(/\.(yml|blockmap|zip)$/i);
    }
  });

  test('highlights the installer for the visitor’s platform', async ({ browser }) => {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
    });
    // Emulate every signal the page reads: UA string, navigator.platform and UA Client Hints.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
      Object.defineProperty(navigator, 'userAgentData', {
        get: () => ({
          platform: 'Windows',
          getHighEntropyValues: () => Promise.resolve({ architecture: 'x86', bitness: '64' }),
        }),
      });
    });
    const page = await context.newPage();
    await page.goto('/download');
    const recommended = page.getByTestId('recommended-download');
    const windowsBuilds = await page.locator('a[data-os="windows"]').count();
    if (windowsBuilds === 0) test.skip(true, 'release has no Windows installer');
    await expect(recommended).toBeVisible();
    await expect(recommended).toContainText('Windows');
    await expect(page.locator('a[data-recommended="true"]')).toHaveAttribute('data-os', 'windows');
    await context.close();
  });

  test('changelog lists releases with notes', async ({ page }) => {
    await page.goto('/changelog');
    await expect(page.locator('article').first()).toBeVisible();
    await expect(page.locator('article time').first()).toHaveAttribute('datetime', /\d{4}-/);
  });
});

test.describe('release pages without a repository', () => {
  test.skip(repoConfigured, 'NEXCODE_GITHUB_REPO is set');

  test('download and changelog show the not-configured state', async ({ page }) => {
    for (const path of ['/download', '/changelog']) {
      await page.goto(path);
      await expect(page.getByTestId('releases-unconfigured')).toBeVisible();
      await expect(page.locator('a[href^="https://github.com"]')).toHaveCount(0);
    }
  });
});
