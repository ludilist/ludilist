import type { CacheOptions } from 'astro';

/** Tag carried by every cached response, so that one purge empties the whole site. */
export const SITE_TAG = 'pages';

/**
 * A week, as the data only changes with an import or a deployment: the import and every deployment purge the cache
 * (`/api/purge`), and a day of stale-while-revalidate keeps pages served while they are rendered again.
 */
export const PAGE_CACHE = { maxAge: 7 * 86_400, swr: 86_400 } as const;

/** Caches the current response for a week, with the site tag and the page's own tags. */
export function cachePage(cache: { set(options: CacheOptions): void }, tags: string[] = []): void {
  cache.set({ ...PAGE_CACHE, tags: [SITE_TAG, ...tags] });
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
