import type { CacheOptions } from 'astro';

/** Tag carried by every cached response, so that one purge empties the whole site. */
export const SITE_TAG = 'pages';

/**
 * 30 days, as a data load or the weekly import purges the pages it changed (`/api/purge`), and a deployment keeps the
 * cache. Past them, a page is still served for 30 more days while it is rendered again in the background: crawlers walking
 * the whole site rarely wait for a render, and the database is woken by fewer of them.
 */
export const PAGE_CACHE = { maxAge: 30 * 86_400, swr: 30 * 86_400 } as const;

type Shown = { id: number };
const gameTags = (games: Shown[]) => [...new Set(games.map((g) => `game:${g.id}`))];

/** Tags of a game page: every game it shows, so that a change to any of them purges it. */
export const gamePageTags = (game: Shown & { baseGame: Shown | null; series: Shown | null; expansions: Shown[]; boxes: Shown[] }): string[] =>
  gameTags([game, ...[game.baseGame, game.series].filter((g) => g !== null), ...game.expansions, ...game.boxes]);

/** Tags of a designer or publisher page: its own, for the games it gains, and those of the games it lists. */
export const creditPageTags = (kind: 'designer' | 'publisher', id: number, games: Shown[]): string[] => [
  `${kind === 'designer' ? 'person' : 'publisher'}:${id}`,
  ...gameTags(games),
];

/** Cloudflare purges at most 100 tags per call. */
export const MAX_PURGE_TAGS = 100;
const PURGEABLE_TAG = /^(games|sitemaps|(game|person|publisher):\d+)$/;

/** The tags a purge request asks for: the whole site without a body, null when the body is not a list of known tags. */
export function purgeTagsOf(body: string): string[] | null {
  if (body === '') return [SITE_TAG];
  let tags: unknown;
  try {
    tags = (JSON.parse(body) as { tags?: unknown } | null)?.tags;
  } catch {
    return null;
  }
  if (!Array.isArray(tags) || tags.length === 0 || tags.length > MAX_PURGE_TAGS) return null;
  return tags.every((tag) => typeof tag === 'string' && PURGEABLE_TAG.test(tag)) ? tags : null;
}

/** Caches the current response (see `PAGE_CACHE`), with the site tag and the page's own tags. */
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
