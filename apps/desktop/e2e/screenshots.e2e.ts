/**
 * Captures website screenshots from the real app running a real task (Ollama). Opt-in:
 *   NEXCODE_CAPTURE_SCREENSHOTS=1 pnpm --filter @nexcode/desktop test:e2e -g screenshots
 * Output: apps/web/public/screenshots/*.png + manifest.json
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { launch, ollamaModel, stubFolderDialog } from './helpers.js';

const out = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../web/public/screenshots',
);

test('capture website screenshots', async () => {
  test.skip(
    !process.env.NEXCODE_CAPTURE_SCREENSHOTS,
    'set NEXCODE_CAPTURE_SCREENSHOTS=1 to capture',
  );
  const model = await ollamaModel();
  test.skip(!model, 'Ollama model not available');
  test.setTimeout(600_000);
  const project = path.join(
    await realpath(await mkdtemp(path.join(os.tmpdir(), 'nx-shot-'))),
    'invoice-utils',
  );
  await mkdir(project);
  await writeFile(
    path.join(project, 'package.json'),
    JSON.stringify(
      { name: 'invoice-utils', type: 'module', scripts: { test: 'node --test' } },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(project, 'money.js'),
    "export function formatCents(cents) {\n  return '$' + cents / 100;\n}\n",
  );
  await writeFile(
    path.join(project, 'money.test.js'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { formatCents } from './money.js';\n\ntest('formats cents with two decimals', () => {\n  assert.equal(formatCents(1050), '$10.50');\n  assert.equal(formatCents(5), '$0.05');\n});\n",
  );
  await mkdir(out, { recursive: true });
  const ctx = await launch();
  const shots: { file: string; alt: string }[] = [];
  const shot = async (file: string, alt: string) => {
    await ctx.page.screenshot({ path: path.join(out, file) });
    shots.push({ file, alt });
  };
  try {
    const { page, app } = ctx;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.getByText(/Detected — \d+ local model/)).toBeVisible();
    await shot(
      'onboarding.png',
      'Nexcode onboarding: connect Anthropic, OpenAI, Gemini, a local Ollama or any OpenAI-compatible server',
    );
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Provider', { exact: true }).selectOption('ollama');
    await page.getByLabel('Model', { exact: true }).selectOption(model ?? '');
    await page.getByRole('button', { name: 'Continue' }).click();
    await stubFolderDialog(app, project);
    await page.getByRole('button', { name: 'Choose project folder' }).click();
    await page.getByRole('radio', { name: 'Auto-edit' }).click();
    await page
      .getByLabel('Message Nexcode')
      .fill(
        'The test in money.test.js fails. Read money.js, fix formatCents so amounts always show two decimals, then run `npm test` to verify.',
      );
    await page.getByLabel('Message Nexcode').press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 300_000 });
    await shot(
      'permission.png',
      'Nexcode asks before running a command, with allow once, always allow and deny',
    );
    await dialog.getByRole('button', { name: 'Allow once' }).click();
    await expect(page.getByLabel('Send')).toBeVisible({ timeout: 300_000 });
    await page.getByRole('tab', { name: 'Diff' }).click();
    await page.waitForTimeout(1500);
    await shot(
      'chat-diff.png',
      'A Nexcode session fixing a bug: streamed answer, tool calls, and the change reviewed in the Diff panel',
    );
    await page.getByRole('tab', { name: 'Terminal' }).click();
    await page.waitForTimeout(800);
    await shot('terminal.png', 'Agent command output in the Terminal panel');
    await writeFile(path.join(out, 'manifest.json'), JSON.stringify(shots, null, 2) + '\n');
  } finally {
    await ctx.cleanup();
    await rm(path.dirname(project), { recursive: true, force: true });
  }
});
