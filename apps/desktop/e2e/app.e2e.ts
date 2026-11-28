import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, ollamaModel, stubFolderDialog, type Launched } from './helpers.js';

/** Set NEXCODE_E2E_EXECUTABLE to run the suite against an installed build instead of out/. */
const executablePath = process.env.NEXCODE_E2E_EXECUTABLE;
const start = () => launch(executablePath ? { executablePath } : {});

let ctx: Launched | undefined;
test.afterEach(async () => {
  await ctx?.cleanup();
  ctx = undefined;
});

test('first run shows onboarding with providers and coming-soon entries', async () => {
  ctx = await start();
  const { page } = ctx;
  await expect(page.getByRole('heading', { name: 'Welcome to Nexcode' })).toBeVisible();
  await expect(page.getByText('Anthropic', { exact: true })).toBeVisible();
  await expect(page.getByText('Coming soon').first()).toBeVisible();
  await expect(page.getByText('AWS Bedrock')).toBeVisible();
  // Security: the renderer has no Node.js access and only the typed bridge.
  const surface = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    bridge: Object.keys((window as unknown as { nexcode: object }).nexcode).sort(),
  }));
  expect(surface.require).toBe('undefined');
  expect(surface.process).toBe('undefined');
  expect(surface.bridge).toEqual([
    'agent',
    'app',
    'files',
    'mcp',
    'projects',
    'providers',
    'sessions',
    'settings',
    'terminal',
  ]);
});

test('configure Ollama, open a project, send a task, approve the edit, file is on disk', async () => {
  const model = await ollamaModel();
  test.skip(!model, 'Ollama is not running or the e2e model is not installed (set OLLAMA_MODEL).');
  const project = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-e2e-project-')));
  try {
    ctx = await start();
    const { page, app } = ctx;
    // 1. Configure provider: Ollama is auto-detected.
    await expect(page.getByText(/Detected — \d+ local model/)).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    // 2. Default model.
    await page.getByLabel('Provider', { exact: true }).selectOption('ollama');
    await expect(page.getByLabel('Model', { exact: true })).toBeVisible();
    await page.getByLabel('Model', { exact: true }).selectOption(model ?? '');
    await page.getByRole('button', { name: 'Continue' }).click();
    // 3. Open the temp project.
    await stubFolderDialog(app, project);
    await page.getByRole('button', { name: 'Choose project folder' }).click();
    await expect(page.getByText('What should we build?')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Ask' })).toHaveAttribute('aria-checked', 'true');
    // 4. Send a task.
    await page
      .getByLabel('Message Nexcode')
      .fill(
        "Create a file named hello.txt containing exactly the text 'hi' using the write_file tool. Do nothing else.",
      );
    await page.getByLabel('Message Nexcode').press('Enter');
    // 5. Approve the edit in the permission dialog.
    const dialog = page.getByRole('dialog', { name: 'Allow this action?' });
    await expect(dialog).toBeVisible({ timeout: 240_000 });
    await expect(dialog).toContainText('hello.txt');
    await dialog.getByRole('button', { name: 'Allow once' }).click();
    // 6. The file really exists on disk with the right content.
    await expect
      .poll(async () => readFile(path.join(project, 'hello.txt'), 'utf8').catch(() => ''), {
        timeout: 120_000,
      })
      .toBe('hi');
    // The Diff panel lists the change.
    await page.getByRole('tab', { name: 'Diff' }).click();
    await expect(page.getByRole('list', { name: 'Changed files' })).toContainText('hello.txt', {
      timeout: 120_000,
    });
    await expect(page.getByLabel('Send')).toBeVisible({ timeout: 240_000 });
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test('terminal panel runs a real shell and the agent tools work in a project', async () => {
  const project = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-e2e-term-')));
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path.join(project, 'needle.txt'), 'find-the-needle-42\n');
    ctx = await start();
    const { page, app } = ctx;
    // Configure a default provider/model directly through the bridge so this test does not need a model.
    const ollama = await page.evaluate(() => window.nexcode.providers.detectOllama());
    test.skip(!ollama.running || ollama.models.length === 0, 'Ollama is not running');
    await page.evaluate(
      (m) => window.nexcode.settings.updateGlobal({ defaultProvider: 'ollama', defaultModel: m }),
      ollama.models[0]?.id ?? '',
    );
    await stubFolderDialog(app, project);
    await page.reload();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Choose project folder' }).click();
    await expect(page.getByText('What should we build?')).toBeVisible();
    // Files panel lists the project file.
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(page.getByRole('list', { name: 'Project files' })).toContainText('needle.txt');
    // Terminal → Shell uses node-pty.
    await page.getByRole('tab', { name: 'Terminal' }).click();
    await page.getByRole('tab', { name: 'Shell' }).click();
    const term = page.locator('.xterm').last();
    await expect(term).toBeVisible();
    await term.click();
    await page.keyboard.type('echo nexcode-$((6*7)) && rg -l find-the-needle .\n');
    await expect(term).toContainText('nexcode-42', { timeout: 20_000 });
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
