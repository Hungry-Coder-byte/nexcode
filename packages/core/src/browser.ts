import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { truncateMiddle } from '@nexcode/shared';
import type { Browser, BrowserContext, Page } from 'playwright-core';

const MAX_TEXT = 6_000;
const MAX_ELEMENTS = 80;
const NAV_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 10_000;

/** Installed Chrome/Edge/Chromium executables to try, in order (NEXCODE_BROWSER first). */
function candidateExecutables(): string[] {
  const env = process.env.NEXCODE_BROWSER;
  const list: string[] = env ? [env] : [];
  if (process.platform === 'darwin')
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    );
  else if (process.platform === 'win32') {
    for (const base of [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
    ])
      if (base)
        list.push(
          path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        );
  } else
    list.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    );
  return list;
}

export function findBrowserExecutable(): string | undefined {
  return candidateExecutables().find((p) => existsSync(p));
}

export interface PageSnapshot {
  url: string;
  title: string;
  text: string;
  elements: string[];
}

interface LogEntry {
  kind: 'console' | 'pageerror' | 'request';
  text: string;
}

/**
 * One headless browser page for an agent session, driven through playwright-core with the
 * Chrome/Edge already installed on the machine (no browser download). Collects console errors
 * and failed requests so the agent can see what broke.
 */
export class BrowserSession {
  private browser: Browser | undefined;
  private context: BrowserContext | undefined;
  private page: Page | undefined;
  private log: LogEntry[] = [];
  private launching: Promise<Page> | undefined;

  constructor(
    private readonly screenshotDir: string = path.join(os.tmpdir(), 'nexcode-screenshots'),
  ) {}

  get isOpen(): boolean {
    return Boolean(this.page && !this.page.isClosed());
  }

  private async ensurePage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    this.launching ??= this.launch().finally(() => (this.launching = undefined));
    return this.launching;
  }

  private async launch(): Promise<Page> {
    const executablePath = findBrowserExecutable();
    if (!executablePath)
      throw new Error(
        'No Chrome, Edge or Chromium found. Install one, or set NEXCODE_BROWSER to a Chromium-based browser executable.',
      );
    const { chromium } = await import('playwright-core');
    this.browser = await chromium.launch({ executablePath, headless: true });
    this.context = await this.browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await this.context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning')
        this.log.push({ kind: 'console', text: `${m.type()}: ${m.text()}` });
    });
    page.on('pageerror', (e) => this.log.push({ kind: 'pageerror', text: e.message }));
    page.on('response', (r) => {
      if (r.status() >= 400)
        this.log.push({
          kind: 'request',
          text: `${String(r.status())} ${r.request().method()} ${r.url()}`,
        });
    });
    page.on('requestfailed', (r) =>
      this.log.push({
        kind: 'request',
        text: `failed ${r.method()} ${r.url()}: ${r.failure()?.errorText ?? ''}`,
      }),
    );
    this.page = page;
    return page;
  }

  /** New console errors, page errors and failed requests since the last call. */
  takeLog(): string[] {
    const out = this.log.map((l) => (l.kind === 'pageerror' ? `uncaught: ${l.text}` : l.text));
    this.log = [];
    return out;
  }

  async open(url: string): Promise<void> {
    const page = await this.ensurePage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  }

  private current(): Page {
    if (!this.page || this.page.isClosed())
      throw new Error('No page is open. Use action "open" first.');
    return this.page;
  }

  /**
   * Text snapshot of the page: URL, title, visible text, and interactive elements numbered
   * `[n]` so later actions can target them (the numbers are stored on the elements).
   */
  async snapshot(): Promise<PageSnapshot> {
    const page = this.current();
    const raw: unknown = await page.evaluate(`(${SNAPSHOT_JS})(${String(MAX_ELEMENTS)})`);
    const data = raw as { url: string; title: string; text: string; elements: string[] };
    return { ...data, text: truncateMiddle(data.text.replace(/\n{3,}/g, '\n\n').trim(), MAX_TEXT) };
  }

  private async target(ref: number): Promise<ReturnType<Page['locator']>> {
    const page = this.current();
    const loc = page.locator(`[data-nexcode-ref="${String(ref)}"]`);
    if ((await loc.count()) === 0)
      throw new Error(
        `No element [${String(ref)}] on the page; take a new snapshot with action "read".`,
      );
    return loc.first();
  }

  async click(ref: number): Promise<void> {
    await (await this.target(ref)).click();
    await this.settle();
  }

  async type(ref: number, text: string, submit: boolean): Promise<void> {
    const el = await this.target(ref);
    await el.fill(text);
    if (submit) {
      await el.press('Enter');
      await this.settle();
    }
  }

  async press(key: string): Promise<void> {
    await this.current().keyboard.press(key);
    await this.settle();
  }

  /** Saves a full-page PNG and returns its path. */
  async screenshot(): Promise<string> {
    const page = this.current();
    await mkdir(this.screenshotDir, { recursive: true });
    const file = path.join(this.screenshotDir, `page-${String(Date.now())}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  }

  private async settle(): Promise<void> {
    const page = this.current();
    await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
    this.log = [];
    await b?.close().catch(() => undefined);
  }
}

/**
 * Runs in the page: numbers visible interactive elements (stored as data-nexcode-ref) and
 * returns the URL, title, visible text and one line per element. Plain JS, since it is
 * serialized into the page.
 */
const SNAPSHOT_JS = `(max) => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const label = (el) => {
    const aria = el.getAttribute('aria-label') || el.getAttribute('title');
    const text = (el.innerText || el.value || el.placeholder || aria || '').replace(/\\s+/g, ' ').trim();
    return text.slice(0, 80);
  };
  document.querySelectorAll('[data-nexcode-ref]').forEach((el) => el.removeAttribute('data-nexcode-ref'));
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=checkbox], [role=tab], [contenteditable=true]';
  const elements = [];
  let n = 0;
  for (const el of Array.from(document.querySelectorAll(sel))) {
    if (!visible(el) || n >= max) continue;
    n++;
    el.setAttribute('data-nexcode-ref', String(n));
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag);
    const type = el.getAttribute('type');
    const name = label(el);
    const extra = tag === 'a' ? ' → ' + (el.getAttribute('href') || '') : type ? ' (' + type + ')' : '';
    elements.push('[' + n + '] ' + role + (name ? ' "' + name + '"' : '') + extra);
  }
  return { url: location.href, title: document.title, text: document.body ? document.body.innerText : '', elements };
}`;

/** Renders a snapshot (and new log lines) as the tool's text result. */
export function formatSnapshot(s: PageSnapshot, log: string[]): string {
  const parts = [
    `${s.title || '(untitled)'} — ${s.url}`,
    s.elements.length
      ? `Interactive elements:\n${s.elements.join('\n')}`
      : 'No interactive elements.',
    `Page text:\n${s.text || '(empty)'}`,
  ];
  if (log.length) parts.push(`Console errors and failed requests:\n${log.slice(-30).join('\n')}`);
  return parts.join('\n\n');
}
