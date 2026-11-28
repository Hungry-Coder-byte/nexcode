const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{12,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /(api[_-]?key["'\s:=]+)[^\s"',}]+/gi,
  /(authorization["'\s:=]+bearer\s+)[^\s"',}]+/gi,
];

/** Removes anything that looks like an API key before it reaches a log line or diagnostics. */
export function redact(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (match: string, prefix?: unknown) =>
      typeof prefix === 'string' && match.startsWith(prefix) ? `${prefix}[redacted]` : '[redacted]',
    );
  }
  return out;
}
