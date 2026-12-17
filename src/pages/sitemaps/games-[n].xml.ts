import type { APIRoute } from 'astro';
import { locales, paths, type Locale } from '../../i18n';
import { cachePage } from '../../lib/cache';
import { listGameSlugs } from '../../lib/games';
import { renderUrlset, SITEMAP_CHUNK, xmlResponse } from '../../lib/sitemap';

export const GET: APIRoute = async ({ site, locals, params, cache }) => {
  const n = Number(params.n);
  if (!Number.isInteger(n) || n < 1) return new Response(null, { status: 404 });
  const db = await locals.db();
  const rows = await listGameSlugs(db, SITEMAP_CHUNK, (n - 1) * SITEMAP_CHUNK);
  if (rows.length === 0) return new Response(null, { status: 404 });
  const entries = rows.map((g) => ({
    paths: Object.fromEntries(locales.map((l) => [l, paths.game(l, g.slugs[l])])) as Record<Locale, string>,
    lastModified: g.changedAt,
  }));
  cachePage(cache, ['sitemaps']);
  return xmlResponse(renderUrlset(site!, entries));
};
