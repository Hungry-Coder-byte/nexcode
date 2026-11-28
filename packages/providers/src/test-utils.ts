/* Test helpers: a routing fetch stub that records requests. Not exported from the package. */
import type { StreamEvent } from './types.js';

export interface RecordedRequest {
  url: string;
  method: string;
  body: unknown;
  headers: Record<string, string>;
}

export type Route = (req: RecordedRequest) => Response | Promise<Response>;

export function installFetch(routes: [match: string | RegExp, route: Route][]): {
  requests: RecordedRequest[];
  restore: () => void;
} {
  const original = globalThis.fetch;
  const requests: RecordedRequest[] = [];
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    let body: unknown = undefined;
    const rawBody = init?.body ?? (input instanceof Request ? await input.text() : undefined);
    if (typeof rawBody === 'string' && rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach(
      (v, k) => (headers[k] = v),
    );
    const rec = { url, method, body, headers };
    requests.push(rec);
    const route = routes.find(([m]) => (typeof m === 'string' ? url.includes(m) : m.test(url)));
    if (!route) throw new TypeError(`fetch failed: no route for ${url}`);
    return route[1](rec);
  };
  return { requests, restore: () => (globalThis.fetch = original) };
}

export function sse(events: (object | string)[], eventNames?: string[]): Response {
  const text = events
    .map((e, i) => {
      const data = typeof e === 'string' ? e : JSON.stringify(e);
      const name = eventNames?.[i];
      return `${name ? `event: ${name}\n` : ''}data: ${data}\n\n`;
    })
    .join('');
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export function ndjsonResponse(lines: object[]): Response {
  return new Response(lines.map((l) => JSON.stringify(l)).join('\n') + '\n', {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson' },
  });
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

export function textOf(events: StreamEvent[]): string {
  return events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
}
