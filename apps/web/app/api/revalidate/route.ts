import { revalidatePath } from 'next/cache';
import { checkRevalidateAuth, RELEASE_PATHS } from '@/lib/revalidate';

/**
 * On-demand revalidation of the release-driven pages, called by the release pipeline after it
 * publishes a GitHub Release:
 *
 *   curl -X POST -H "Authorization: Bearer $REVALIDATE_SECRET" https://<site>/api/revalidate
 */
export function POST(request: Request): Response {
  const auth = checkRevalidateAuth(request.headers);
  if (auth === 'unconfigured') {
    return Response.json(
      { ok: false, error: 'Revalidation is disabled: REVALIDATE_SECRET is not set.' },
      { status: 503 },
    );
  }
  if (auth === 'unauthorized') {
    return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  for (const p of RELEASE_PATHS) revalidatePath(p);
  return Response.json({ ok: true, revalidated: RELEASE_PATHS, now: Date.now() });
}
