import { z } from 'zod';
import { formatSnapshot } from '../browser.js';
import { defineTool, ToolError } from './types.js';

const host = (url: string | undefined): string => {
  try {
    return url ? new URL(url).host : 'session';
  } catch {
    return url ?? 'session';
  }
};

/** Drives a headless browser to check web apps: open pages, read them, click, type, see errors. */
export const browserTool = defineTool({
  name: 'browser',
  description: `Use a headless browser (the installed Chrome/Edge) to check a web app, e.g. your dev server after a change.
- "open" a URL, then "read" the page: you get the title, visible text and interactive elements numbered [n].
- "click" ref n, "type" text into ref n (submit: true presses Enter), "press" a key (e.g. "Escape").
- Every action returns a fresh snapshot plus new console errors and failed requests; "console" returns just those.
- "screenshot" saves a PNG for the user (you only get its path). "close" ends the browser.
Start the dev server first (shell with background: true) and open its URL.`,
  kind: 'network',
  schema: z.object({
    action: z.enum(['open', 'read', 'click', 'type', 'press', 'screenshot', 'console', 'close']),
    url: z.string().optional().describe('For "open": an http(s) URL.'),
    ref: z.number().int().positive().optional().describe('For "click"/"type": element number [n].'),
    text: z.string().optional().describe('For "type": the text to enter.'),
    submit: z.boolean().optional().describe('For "type": press Enter afterwards.'),
    key: z.string().optional().describe('For "press": a key such as Enter, Escape, ArrowDown.'),
  }),
  describe: (i) =>
    i.action === 'open'
      ? `Browser: open ${i.url ?? ''}`
      : i.action === 'click'
        ? `Browser: click [${String(i.ref ?? '?')}]`
        : i.action === 'type'
          ? `Browser: type into [${String(i.ref ?? '?')}]`
          : i.action === 'press'
            ? `Browser: press ${i.key ?? ''}`
            : `Browser: ${i.action}`,
  // Opening asks per site (browser(localhost:3000)); later actions share one rule.
  ruleSubject: (i) => (i.action === 'open' ? host(i.url) : 'session'),
  async execute(input, ctx) {
    const browser = ctx.browser;
    if (!browser) throw new ToolError('The browser is not available here.');
    const need = <T>(v: T | undefined, what: string): T => {
      if (v === undefined || v === '') throw new ToolError(`"${input.action}" needs ${what}.`);
      return v;
    };
    switch (input.action) {
      case 'open': {
        const url = need(input.url, 'a url');
        if (!/^https?:\/\//i.test(url)) throw new ToolError('Only http(s) URLs can be opened.');
        await browser.open(url);
        break;
      }
      case 'read':
        break;
      case 'click':
        await browser.click(need(input.ref, 'ref'));
        break;
      case 'type':
        await browser.type(need(input.ref, 'ref'), need(input.text, 'text'), input.submit ?? false);
        break;
      case 'press':
        await browser.press(need(input.key, 'key'));
        break;
      case 'screenshot':
        return { content: `Saved a full-page screenshot to ${await browser.screenshot()}` };
      case 'console': {
        const log = browser.takeLog();
        return { content: log.length ? log.join('\n') : 'No console errors or failed requests.' };
      }
      case 'close':
        await browser.close();
        return { content: 'Closed the browser.' };
    }
    return { content: formatSnapshot(await browser.snapshot(), browser.takeLog()) };
  },
});
