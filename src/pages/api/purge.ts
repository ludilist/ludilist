import type { APIRoute } from 'astro';
import { cache, env } from 'cloudflare:workers';
import { isPurgeAuthorized, purgeTagsOf } from '../../lib/cache';

/**
 * Purges the page cache: the pages carrying the tags of a `{ "tags": [...] }` body (a data load, `pnpm purge:changed`),
 * or the whole site without a body (the weekly import, a deployment). Needs the `PURGE_TOKEN` Worker secret as a bearer
 * token, and refuses everything while that secret is unset. Answers 429 when Cloudflare turns the purge down, which it
 * does past its rate limit: nothing was purged, and the caller tries again.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(await isPurgeAuthorized(request.headers.get('Authorization'), env.PURGE_TOKEN))) return new Response(null, { status: 401 });
  const tags = purgeTagsOf(await request.text());
  if (!tags) return new Response(null, { status: 400 });
  const { success } = await cache.purge({ tags });
  return new Response(null, { status: success ? 204 : 429 });
};
