import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { isPurgeAuthorized, SITE_TAG } from '../../lib/cache';

/**
 * Empties the page cache of the whole site. Called at the end of every import and after every deployment,
 * with the `PURGE_TOKEN` Worker secret as a bearer token; refuses everything while that secret is unset.
 */
export const POST: APIRoute = async ({ request, cache }) => {
  if (!(await isPurgeAuthorized(request.headers.get('Authorization'), env.PURGE_TOKEN))) return new Response(null, { status: 401 });
  await cache.invalidate({ tags: SITE_TAG });
  return new Response(null, { status: 204 });
};
