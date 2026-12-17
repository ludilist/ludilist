import type { APIRoute } from 'astro';
import { count } from 'drizzle-orm';
import { games } from '../lib/db/schema';
import { cachePage } from '../lib/cache';
import { countCreditPages } from '../lib/credits';
import { indexableGames } from '../lib/games';
import { renderIndex, SITEMAP_CHUNK, xmlResponse } from '../lib/sitemap';

export const GET: APIRoute = async ({ site, locals, cache }) => {
  const db = await locals.db();
  const [[{ total }], credits] = await Promise.all([db.select({ total: count() }).from(games).where(indexableGames), countCreditPages(db)]);
  // Each game yields one URL per language, so files are split by number of games.
  const chunks = Math.max(1, Math.ceil(total / SITEMAP_CHUNK));
  const files = [
    '/sitemaps/pages.xml',
    ...Array.from({ length: chunks }, (_, i) => `/sitemaps/games-${i + 1}.xml`),
    ...Array.from({ length: Math.ceil(credits / SITEMAP_CHUNK) }, (_, i) => `/sitemaps/credits-${i + 1}.xml`),
  ];
  cachePage(cache, ['sitemaps']);
  return xmlResponse(renderIndex(site!, files));
};
