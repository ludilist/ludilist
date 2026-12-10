import type { APIRoute } from 'astro';
import { locales, paths, type Locale } from '../../i18n';
import { renderUrlset, xmlResponse } from '../../lib/sitemap';

const all = (fn: (l: Locale) => string) => Object.fromEntries(locales.map((l) => [l, fn(l)])) as Record<Locale, string>;

export const GET: APIRoute = ({ site }) =>
  xmlResponse(renderUrlset(site!, [{ paths: all(paths.home) }, { paths: all((l) => paths.games(l)) }, { paths: all(paths.sources) }]));
