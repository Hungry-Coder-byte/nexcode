import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BrowserSession, findBrowserExecutable } from './browser.js';
import { tempDir, toolContext } from './test-helpers.js';
import { browserTool } from './tools/browser-tool.js';

const PAGE = `<!doctype html><title>Demo app</title>
<h1>Counter</h1>
<p id="count">Clicks: 0</p>
<button onclick="n++;document.getElementById('count').textContent='Clicks: '+n;console.error('clicked '+n)">Add one</button>
<form onsubmit="event.preventDefault();document.getElementById('hello').textContent='Hello, '+this.name.value">
  <input name="name" placeholder="Your name">
</form>
<p id="hello"></p>
<a href="/missing">Broken link</a>
<img src="/nope.png" alt="">
<script>let n = 0;</script>`;

describe.runIf(Boolean(findBrowserExecutable()))('browser tool (installed Chrome/Edge)', () => {
  let server: Server;
  let base: string;
  let cleanup: () => Promise<void>;
  let dir: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(PAGE);
      } else {
        res.writeHead(404);
        res.end('not found');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    ({ dir, cleanup } = await tempDir('nexcode-browser-'));
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    await cleanup();
  });

  it('opens a page, clicks, types and reports console errors and failed requests', async () => {
    const browser = new BrowserSession(dir);
    const ctx = { ...(await toolContext(dir)), browser };
    try {
      const opened = await browserTool.execute({ action: 'open', url: `${base}/` }, ctx);
      expect(opened.content).toContain(`Demo app — ${base}/`);
      expect(opened.content).toContain('[1] button "Add one"');
      expect(opened.content).toContain('[2] input "Your name"');
      expect(opened.content).toContain('[3] link "Broken link" → /missing');
      expect(opened.content).toContain('404 GET');

      const clicked = await browserTool.execute({ action: 'click', ref: 1 }, ctx);
      expect(clicked.content).toContain('Clicks: 1');
      expect(clicked.content).toContain('error: clicked 1');

      const typed = await browserTool.execute(
        { action: 'type', ref: 2, text: 'Ada', submit: true },
        ctx,
      );
      expect(typed.content).toContain('Hello, Ada');

      const shot = await browserTool.execute({ action: 'screenshot' }, ctx);
      const file = /to (.+\.png)$/.exec(shot.content)?.[1];
      expect(file && existsSync(file)).toBe(true);

      await expect(browserTool.execute({ action: 'click', ref: 99 }, ctx)).rejects.toThrow(
        'No element [99]',
      );
      expect(browserTool.ruleSubject?.({ action: 'open', url: `${base}/x` })).toBe(
        new URL(base).host,
      );
      expect(browserTool.ruleSubject?.({ action: 'click', ref: 1 })).toBe('session');
      expect((await browserTool.execute({ action: 'close' }, ctx)).content).toBe(
        'Closed the browser.',
      );
      await expect(browserTool.execute({ action: 'read' }, ctx)).rejects.toThrow('No page is open');
    } finally {
      await browser.close();
    }
  }, 60_000);

  it('rejects non-http URLs', async () => {
    const ctx = { ...(await toolContext(dir)), browser: new BrowserSession(dir) };
    await expect(
      browserTool.execute({ action: 'open', url: 'file:///etc/passwd' }, ctx),
    ).rejects.toThrow('Only http(s)');
  });
});
