import { createHash, timingSafeEqual } from 'node:crypto';

/** Paths whose content comes from the GitHub Releases API. */
export const RELEASE_PATHS = ['/download', '/changelog'] as const;

export type AuthResult = 'ok' | 'unconfigured' | 'unauthorized';

/** Extracts the secret from `Authorization: Bearer <secret>` or `x-revalidate-secret`. */
export function secretFromHeaders(headers: Headers): string | undefined {
  const auth = headers.get('authorization');
  const bearer = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] : undefined;
  return bearer?.trim() || headers.get('x-revalidate-secret')?.trim() || undefined;
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

/** Constant-time check of the request secret against `REVALIDATE_SECRET`. */
export function checkRevalidateAuth(
  headers: Headers,
  expected: string | undefined = process.env.REVALIDATE_SECRET,
): AuthResult {
  if (!expected?.trim()) return 'unconfigured';
  const given = secretFromHeaders(headers);
  if (!given) return 'unauthorized';
  return timingSafeEqual(digest(given), digest(expected.trim())) ? 'ok' : 'unauthorized';
}
