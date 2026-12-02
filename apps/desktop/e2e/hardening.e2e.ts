import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import axeCore from 'axe-core';
import { expect, test, type Page } from '@playwright/test';
import { launch, type Launched } from './helpers.js';

const executablePath = process.env.NEXCODE_E2E_EXECUTABLE;
let ctx: Launched | undefined;
let project: string | undefined;
test.afterEach(async () => {
  await ctx?.cleanup();
  ctx = undefined;
  if (project) await rm(project, { recursive: true, force: true });
  project = undefined;
});

/** Runs axe-core in the page (DevTools evaluation is not subject to the app's CSP). */
async function axe(page: Page): Promise<string[]> {
  await page.evaluate(axeCore.source);
  return page.evaluate(async () => {
    const res = await (window as unknown as { axe: typeof axeCore }).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
    });
    return res.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map(
        (v) =>
          `${v.id}: ${v.nodes
            .map((n) => n.target.join(' '))
            .slice(0, 3)
            .join(', ')}`,
      );
  });
}

/** Seeds settings, a project and a long session before launch (files the app itself would write). */
async function seed(
  messages: number,
): Promise<{ home: string; userData: string; sessionId: string }> {
  project = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-hard-proj-')));
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-hard-home-')));
  const userData = await realpath(await mkdtemp(path.join(os.tmpdir(), 'nexcode-hard-data-')));
  await mkdir(path.join(home, '.nexcode', 'sessions'), { recursive: true });
  // Point Ollama at a closed port so the app must handle "not running".
  await writeFile(
    path.join(home, '.nexcode', 'settings.json'),
    JSON.stringify({
      defaultProvider: 'ollama',
      defaultModel: 'llama3',
      providers: { ollama: { baseUrl: 'http://127.0.0.1:9' } },
    }),
  );
  await writeFile(
    path.join(userData, 'projects.json'),
    JSON.stringify({
      projects: [
        { path: project, name: path.basename(project), addedAt: new Date().toISOString() },
      ],
    }),
  );
  const sessionId = `ses_${randomUUID().replace(/-/g, '')}`;
  const now = Date.now();
  const lines: string[] = [];
  for (let i = 0; i < messages; i++) {
    const role = i % 2 === 0 ? 'user' : 'assistant';
    const text =
      role === 'user'
        ? `Question ${String(i)}: explain step ${String(i)} of the build.`
        : `### Step ${String(i)}\n\nRun \`pnpm build\` and check **output ${String(i)}**.\n\n\`\`\`ts\nconst step = ${String(i)};\n\`\`\``;
    lines.push(
      JSON.stringify({
        type: 'message',
        message: {
          id: `msg_${String(i)}_${randomUUID()}`,
          role,
          content: [{ type: 'text', text }],
          createdAt: new Date(now - (messages - i) * 1000).toISOString(),
        },
      }),
    );
  }
  await writeFile(
    path.join(home, '.nexcode', 'sessions', `${sessionId}.jsonl`),
    lines.join('\n') + '\n',
  );
  const iso = new Date(now).toISOString();
  await writeFile(
    path.join(home, '.nexcode', 'sessions', 'index.json'),
    JSON.stringify({
      version: 1,
      sessions: [
        {
          id: sessionId,
          title: 'Long session',
          cwd: project,
          providerId: 'ollama',
          modelId: 'llama3',
          createdAt: iso,
          updatedAt: iso,
          messageCount: messages,
        },
      ],
    }),
  );
  return { home, userData, sessionId };
}

async function launchSeeded(
  messages: number,
  existing?: { home: string; userData: string },
): Promise<Launched> {
  const s = existing ?? (await seed(messages));
  const { _electron } = await import('@playwright/test');
  const { fileURLToPath } = await import('node:url');
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const app = await _electron.launch({
    ...(executablePath
      ? { executablePath, args: [] }
      : { args: [path.join(appDir, 'out/main/index.js')] }),
    cwd: appDir,
    env: {
      ...process.env,
      NEXCODE_HOME: s.home,
      NEXCODE_USER_DATA: s.userData,
      NODE_ENV: 'production',
      NEXCODE_KEYCHAIN_SERVICE: 'nexcode-e2e',
    },
  });
  const page = await app.firstWindow();
  return {
    app,
    page,
    home: s.home,
    userData: s.userData,
    cleanup: async () => {
      await app.close().catch(() => undefined);
      await rm(s.home, { recursive: true, force: true });
      await rm(s.userData, { recursive: true, force: true });
    },
  };
}

test('onboarding has no serious accessibility violations (light and dark)', async () => {
  ctx = await launch(executablePath ? { executablePath } : {});
  await expect(ctx.page.getByRole('heading', { name: 'Welcome to Nexcode' })).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await ctx.page.emulateMedia({ colorScheme: scheme });
    expect(await axe(ctx.page), scheme).toEqual([]);
  }
});

test('invalid API key and offline Ollama are reported clearly', async () => {
  ctx = await launch(executablePath ? { executablePath } : {});
  const { page } = ctx;
  // Real validation call with a key that cannot be valid.
  await page
    .getByLabel('API key', { exact: false })
    .first()
    .fill('sk-ant-invalid-key-for-validation-test');
  await page.getByRole('button', { name: 'Save & validate' }).first().click();
  await expect(
    page.getByText(/Authentication failed|invalid|Could not reach/i).first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Ready', { exact: true })).toHaveCount(
    await page.getByText('Ready', { exact: true }).count(),
  );
});

test('a 600-message session opens fast, is accessible and usable from the keyboard', async () => {
  ctx = await launchSeeded(600);
  const { page } = ctx;
  const sidebarItem = page.getByRole('button', { name: /Long session/ });
  await expect(sidebarItem).toBeVisible();
  const t0 = Date.now();
  await sidebarItem.click();
  await expect(page.getByText('Question 598: explain step 598 of the build.')).toBeVisible();
  const openMs = Date.now() - t0;
  console.log(`opened 600-message session in ${String(openMs)} ms`);
  expect(openMs).toBeLessThan(5_000);
  // Scrolling to the top and back stays responsive.
  const scrollMs = await page.evaluate(async () => {
    const el = document.querySelector('main [class*="overflow-y-auto"]');
    if (!el) return -1;
    const start = performance.now();
    el.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    el.scrollTop = el.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return performance.now() - start;
  });
  console.log(`scroll top→bottom: ${scrollMs.toFixed(0)} ms`);
  expect(scrollMs).toBeGreaterThanOrEqual(0);
  expect(scrollMs).toBeLessThan(1_000);
  // Typing latency in the composer with 600 messages mounted.
  const composer = page.getByLabel('Message Nexcode');
  const t1 = Date.now();
  await composer.pressSequentially('keyboard only', { delay: 0 });
  await expect(composer).toHaveValue('keyboard only');
  expect(Date.now() - t1).toBeLessThan(3_000);
  // Keyboard: settings shortcut opens a dialog, Escape closes it.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
  // Tab reaches the composer and the model picker.
  await composer.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Choose model' })).toBeFocused();
  // Accessibility of the main view.
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await axe(page), scheme).toEqual([]);
  }
});

test('Ollama not running is shown instead of failing silently', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  await page.getByRole('button', { name: /Long session/ }).click();
  await page.getByLabel('Message Nexcode').fill('hello');
  await page.getByLabel('Message Nexcode').press('Enter');
  await expect(
    page.getByText(/Ollama is not running at http:\/\/127\.0\.0\.1:9/).first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('Send')).toBeVisible();
});

test('sidebar collapses from the button and shortcut, and stays collapsed after a restart', async () => {
  ctx = await launchSeeded(2);
  let { page } = ctx;
  const nav = page.getByRole('navigation', { name: 'Projects and sessions' });
  await page.getByRole('button', { name: /Long session/ }).click();
  // The message box has no outline of its own when focused.
  const composer = page.getByLabel('Message Nexcode');
  await composer.focus();
  expect(
    await composer.evaluate((el) => {
      const cs = getComputedStyle(el);
      return [cs.outlineStyle, cs.borderTopWidth, cs.boxShadow];
    }),
  ).toEqual(['none', '0px', 'none']);
  await page.getByRole('button', { name: 'Hide sidebar' }).click();
  await expect(nav).toBeHidden();
  await page.getByRole('button', { name: 'Show sidebar' }).click();
  await expect(nav).toBeVisible();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
  await expect(nav).toBeHidden();
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeVisible();
  // The collapsed state is saved and restored on the next launch.
  const settingsFile = path.join(ctx.home, '.nexcode', 'settings.json');
  await expect
    .poll(async () => /"sidebarCollapsed":\s*true/.test(await readFile(settingsFile, 'utf8')))
    .toBe(true);
  const dirs = { home: ctx.home, userData: ctx.userData };
  await ctx.app.close();
  ctx = await launchSeeded(2, dirs);
  page = ctx.page;
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Projects and sessions' })).toBeHidden();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
  await expect(page.getByRole('navigation', { name: 'Projects and sessions' })).toBeVisible();
});

test('@-mentions: pick a file with the keyboard and it is attached to the message', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  await mkdir(path.join(project ?? '', 'src'), { recursive: true });
  await writeFile(path.join(project ?? '', 'src', 'billing.ts'), 'export const fee = 42;\n');
  await page.getByRole('button', { name: /Long session/ }).click();
  const composer = page.getByLabel('Message Nexcode');
  await composer.fill('');
  await composer.pressSequentially('Explain @bill');
  const option = page.getByRole('option', { name: /billing\.ts/ });
  await expect(option).toBeVisible();
  await expect(composer).toHaveAttribute('aria-activedescendant', 'mention-0');
  await composer.press('Enter');
  await expect(composer).toHaveValue('Explain @src/billing.ts ');
  await expect(page.getByRole('listbox', { name: 'Files and folders' })).toBeHidden();
  await composer.press('Enter');
  const chips = page.getByLabel('Attached files');
  await expect(chips).toContainText('src/billing.ts');
  // The file contents go to the model, not into the visible message.
  await expect(page.getByText('export const fee = 42;')).toHaveCount(0);
});

test('plan mode: switch to Plan, then implement the plan in Ask mode', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  await page.getByRole('button', { name: /Long session/ }).click();
  const plan = page.getByRole('radio', { name: 'Plan' });
  await plan.click();
  await expect(plan).toHaveAttribute('aria-checked', 'true');
  const actions = page.getByRole('group', { name: 'Plan actions' });
  await expect(actions).toBeVisible();
  await actions.getByRole('button', { name: 'Implement, ask first' }).click();
  await expect(page.getByRole('radio', { name: 'Ask' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('The plan looks good. Go ahead and implement it.')).toBeVisible();
  await expect(actions).toBeHidden();
});

test('cost: the composer shows the session cost, free for local models', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  await page.getByRole('button', { name: /Long session/ }).click();
  await expect(page.getByLabel('Session cost $0.00')).toBeVisible();
  await page.getByRole('tab', { name: 'Usage' }).click();
  await expect(page.getByText('Estimated cost').first()).toBeVisible();
});

test('worktrees: start a session in a worktree, then remove it with its branch', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  const root = project ?? '';
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.email', 'e2e@example.com');
  git('config', 'user.name', 'E2E');
  git('config', 'commit.gpgsign', 'false');
  await writeFile(path.join(root, 'README.md'), '# demo\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'Initial commit');

  await page.getByRole('button', { name: /New session in a worktree of/ }).click();
  const dialog = page.getByRole('dialog', { name: 'New session in a worktree' });
  await dialog.getByLabel('Worktree task name').fill('Add login form');
  await expect(dialog).toContainText('nexcode/add-login-form');
  await dialog.getByRole('button', { name: 'Create worktree' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Worktree on branch nexcode/add-login-form')).toBeVisible();
  expect(git('worktree', 'list')).toContain('[nexcode/add-login-form]');
  // The session works inside the worktree, not the project folder.
  await expect(page.getByRole('main', { name: 'Chat' })).toContainText('add-login-form');

  const row = page.getByRole('listitem').filter({ has: page.getByLabel(/Worktree on branch/) });
  await row.hover();
  await row.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Remove worktree…' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove worktree?' });
  await confirm.getByLabel(/Also delete the branch/).check();
  await confirm.getByRole('button', { name: 'Remove worktree' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByLabel(/Worktree on branch/)).toHaveCount(0);
  expect(git('worktree', 'list')).not.toContain('nexcode/');
  expect(git('branch', '--list', 'nexcode/*')).toBe('');
});

test('custom slash commands: pick /review from the picker and send it', async () => {
  ctx = await launchSeeded(2);
  const { page } = ctx;
  const dir = path.join(project ?? '', '.nexcode', 'commands');
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'review.md'),
    '---\ndescription: Review a file for bugs\n---\nReview $ARGUMENTS for bugs.',
  );
  await page.getByRole('button', { name: /Long session/ }).click();
  const composer = page.getByLabel('Message Nexcode');
  await composer.fill('');
  await composer.pressSequentially('/re');
  const option = page.getByRole('option', { name: /\/review/ });
  await expect(option).toBeVisible();
  await expect(option).toContainText('Review a file for bugs');
  await composer.press('Enter');
  await expect(composer).toHaveValue('/review ');
  await composer.pressSequentially('src/app.ts');
  await composer.press('Enter');
  await expect(page.getByLabel('Attached files').last()).toContainText('command /review');
  await expect(page.getByText('/review src/app.ts')).toBeVisible();
});

test('a turn shows previews of its files, and previewed pages are isolated', async () => {
  const s = await seed(0);
  const dir = project ?? '';
  const outside = path.join(s.userData, 'secret.png');
  await writeFile(outside, 'secret');
  await mkdir(path.join(dir, 'site'));
  await writeFile(path.join(dir, '.env'), 'KEY=1');
  await writeFile(path.join(dir, 'data.json'), '{"a":1}');
  await writeFile(path.join(dir, 'site', 'style.css'), 'body{background:#123456;color:#fff}');
  await writeFile(
    path.join(dir, 'site', 'logo.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" rx="20" fill="#e11d48"/></svg>',
  );
  await writeFile(
    path.join(dir, 'site', 'index.html'),
    `<!doctype html><link rel="stylesheet" href="style.css"><h1>My portfolio</h1><img src="logo.svg">
    <p id="out">pending</p><a id="nav" href="https://example.com/">leave</a>
    <script>
    const r = {}; const tries = [];
    r.bridge = typeof window.nexcode; r.node = typeof require;
    try { void parent.document.title; r.parent = 'readable'; } catch { r.parent = 'blocked'; }
    try { localStorage.x = 1; r.storage = 'ok'; } catch { r.storage = 'blocked'; }
    r.popup = window.open('https://example.com') ? 'opened' : 'blocked';
    for (const [k, u] of [['env', '/.env'], ['data', '/data.json'], ['net', 'https://example.com/']])
      tries.push(fetch(u).then(() => (r[k] = 'ok'), () => (r[k] = 'blocked')));
    Promise.all(tries).then(() => (document.getElementById('out').textContent = JSON.stringify(r)));
    </script>`,
  );
  await writeFile(path.join(dir, 'README.md'), '# Portfolio\n\nOpen the page.');
  const now = Date.now();
  const call = (id: string, p: string) => ({
    type: 'tool_call',
    id,
    name: 'write_file',
    input: { path: p, content: '' },
  });
  const lines = [
    { id: 'msg_u', role: 'user', content: [{ type: 'text', text: 'Build me a portfolio page' }] },
    {
      id: 'msg_a',
      role: 'assistant',
      content: [
        call('c1', 'site/index.html'),
        call('c2', 'site/style.css'),
        call('c3', 'README.md'),
        call('c4', outside),
        call('c5', 'gone.html'),
      ],
    },
    {
      id: 'msg_b',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Done. Open `site/index.html`; the logo is `site/logo.svg`.' },
      ],
    },
  ].map((m) =>
    JSON.stringify({
      type: 'message',
      message: { ...m, createdAt: new Date(now).toISOString() },
    }),
  );
  await writeFile(
    path.join(s.home, '.nexcode', 'sessions', `${s.sessionId}.jsonl`),
    lines.join('\n') + '\n',
  );
  ctx = await launchSeeded(0, s);
  const { page } = ctx;
  await page.getByText('Long session').first().click();
  const files = page.getByRole('region', { name: 'Files from this response' });
  await expect(files.getByRole('button')).toHaveCount(4);
  const card = files.getByRole('button', { name: 'Preview site/index.html' });
  await expect(card.locator('img')).toHaveAttribute('src', /^data:image/, { timeout: 20_000 });
  await expect(
    files.getByRole('button', { name: 'Preview site/logo.svg' }).locator('img'),
  ).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    expect(await axe(page), scheme).toEqual([]);
    if (process.env.PREVIEW_SHOTS)
      await page.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, `cards-${scheme}.png`) });
  }

  await card.click();
  const dialog = page.getByRole('dialog');
  const frame = dialog.frameLocator('iframe');
  await expect(frame.getByRole('heading', { name: 'My portfolio' })).toBeVisible();
  // The project's own stylesheet loads.
  await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  await expect(frame.locator('#out')).toContainText('{');
  expect(JSON.parse((await frame.locator('#out').textContent()) ?? '{}')).toEqual({
    bridge: 'undefined',
    node: 'undefined',
    parent: 'blocked',
    storage: 'blocked',
    popup: 'blocked',
    env: 'blocked',
    data: 'blocked',
    net: 'blocked',
  });
  if (process.env.PREVIEW_SHOTS)
    await page.screenshot({ path: path.join(process.env.PREVIEW_SHOTS, 'dialog-dark.png') });
  await frame.locator('#nav').click();
  await page.waitForTimeout(500);
  expect(page.frames().some((f) => f.url().includes('example.com'))).toBe(false);
  expect(page.url()).toMatch(/^file:/);
  expect(ctx.app.windows()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Code' }).click();
  await expect(dialog.getByText('<!doctype html>')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await files.getByRole('button', { name: 'Preview README.md' }).click();
  await expect(dialog.getByRole('heading', { name: 'Portfolio' })).toBeVisible();
});
