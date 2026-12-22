import { PAGE_CACHE, SITE_TAG } from './cache';

/** Pages rendered ahead of time live in the bucket under this prefix, gzipped. */
export const STORED_PAGE_PREFIX = 'pages/';

const STORED_PATH = /^\/([a-z]{2}(\/|$)|sitemaps\/|robots\.txt$|sitemap\.xml$)/;
const LISTING_PAGE = /^\?page=([2-9]|[1-9]\d+)$/;

/**
 * The bucket key of a page, or null for what is never stored: the root redirect, the API, and any query other than a
 * page number after the first (filters and tracking parameters are rendered on demand).
 */
export function pageKey(url: URL): string | null {
  if (!STORED_PATH.test(url.pathname)) return null;
  if (url.search !== '' && !LISTING_PAGE.test(url.search)) return null;
  return `${STORED_PAGE_PREFIX}${url.pathname.slice(1)}${url.search}`;
}

const CDN_CACHE = `public, max-age=${PAGE_CACHE.maxAge}, stale-while-revalidate=${PAGE_CACHE.swr}`;

/** The stored page answering a request, or null when the site has to render it. */
export async function servePage(request: Request, bucket: R2Bucket): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const key = pageKey(new URL(request.url));
  if (key === null) return null;

  const object = await bucket.get(key, { onlyIf: request.headers });
  if (object === null) return null;

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Cloudflare-CDN-Cache-Control', CDN_CACHE);
  headers.set('Cache-Tag', SITE_TAG);
  headers.set('Vary', 'Accept-Encoding');

  if (!('body' in object)) return new Response(null, { status: 304, headers });
  const accepted = request.headers.get('Accept-Encoding');
  const gzipped = accepted === null || /\bgzip\b/.test(accepted);
  if (!gzipped) headers.delete('Content-Encoding');
  if (request.method === 'HEAD') return new Response(null, { headers });
  if (gzipped) return new Response(object.body, { headers, encodeBody: 'manual' });
  return new Response(object.body.pipeThrough(new DecompressionStream('gzip')), { headers });
}
