import { locales, type Locale } from '../i18n';

/**
 * Games, or designers and publishers, per sitemap file. Each has one URL per language (Google's limit is 50,000 URLs);
 * kept well below, as a Worker has little processing time to render a file.
 */
export const SITEMAP_CHUNK = 5_000;

export type SitemapEntry = {
  /** Path of the page in every language. */
  paths: Record<Locale, string>;
  lastModified?: Date;
};

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One <url> entry per language, each listing all its language versions. */
export function renderUrlset(site: URL, entries: SitemapEntry[]): string {
  const abs = (p: string) => escape(new URL(p, site).href);
  const urls = entries.flatMap((entry) =>
    locales.map((locale) => {
      const links = locales
        .map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${abs(entry.paths[l])}"/>`)
        .join('');
      const lastmod = entry.lastModified ? `<lastmod>${entry.lastModified.toISOString().slice(0, 10)}</lastmod>` : '';
      return `<url><loc>${abs(entry.paths[locale])}</loc>${lastmod}${links}</url>`;
    }),
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join('')}</urlset>\n`;
}

export function renderIndex(site: URL, files: string[]): string {
  const items = files.map((f) => `<sitemap><loc>${escape(new URL(f, site).href)}</loc></sitemap>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${items}</sitemapindex>\n`;
}

export const xmlResponse = (body: string) =>
  new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
