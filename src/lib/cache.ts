import type { CacheOptions } from 'astro';

/** Tag carried by every cached response, so that one purge empties the whole site. */
export const SITE_TAG = 'pages';

/**
 * 30 days, as a render of the pages that changed purges the whole cache (`/api/purge`), and a deployment keeps the
 * cache. Past them, a page is still served for 30 more days while it is rendered again in the background: crawlers walking
 * the whole site rarely wait for a render, and the database is woken by fewer of them.
 */
export const PAGE_CACHE = { maxAge: 30 * 86_400, swr: 30 * 86_400 } as const;

/** The tags a purge request asks for: the whole site, which takes an empty body; null for any other body. */
export const purgeTagsOf = (body: string): string[] | null => (body === '' ? [SITE_TAG] : null);

/** Caches the current response (see `PAGE_CACHE`), with the site tag. */
export function cachePage(cache: { set(options: CacheOptions): void }): void {
  cache.set({ ...PAGE_CACHE, tags: [SITE_TAG] });
}

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/**
 * Whether an `Authorization` header carries the purge secret as a bearer token. Both sides are hashed first so the
 * comparison always covers 32 bytes, then compared in constant time; nothing is accepted while no secret is set.
 */
export async function isPurgeAuthorized(header: string | null, secret: string | undefined): Promise<boolean> {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const [given, expected] = await Promise.all([digest(header.slice('Bearer '.length)), digest(secret)]);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= given[i]! ^ expected[i]!;
  return difference === 0;
}
