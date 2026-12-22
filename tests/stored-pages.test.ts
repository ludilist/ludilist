import { gzipSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { pageKey, servePage, STORED_PAGE_PREFIX } from '../src/lib/stored-pages';

const html = '<!doctype html><title>Catan</title>';
const stored = gzipSync(html);
const etag = '"abc123"';

/** An in-memory bucket following R2's `get(key, { onlyIf })` contract: no body when `If-None-Match` matches. */
const bucketWith = (key: string): R2Bucket => {
  const object = {
    httpEtag: etag,
    writeHttpMetadata: (headers: Headers) => {
      headers.set('Content-Type', 'text/html; charset=utf-8');
      headers.set('Content-Encoding', 'gzip');
    },
  };
  return {
    get: async (requested: string, options?: { onlyIf?: Headers }) => {
      if (requested !== key) return null;
      if (options?.onlyIf?.get('If-None-Match') === etag) return object;
      return { ...object, body: new Blob([stored]).stream() };
    },
  } as unknown as R2Bucket;
};

const fetchPage = (path = '/fr/jeux/catan', init: RequestInit = {}) =>
  servePage(new Request(`https://ludilist.test${path}`, init), bucketWith('pages/fr/jeux/catan'));

describe('pageKey', () => {
  const keyOf = (path: string) => pageKey(new URL(`https://ludilist.test${path}`));

  it('should store a page under the prefix, then its path', () => {
    expect(STORED_PAGE_PREFIX).toBe('pages/');
    expect(keyOf('/fr/jeux/catan')).toBe('pages/fr/jeux/catan');
    expect(keyOf('/fr')).toBe('pages/fr');
    expect(keyOf('/sitemaps/games-1.xml')).toBe('pages/sitemaps/games-1.xml');
    expect(keyOf('/robots.txt')).toBe('pages/robots.txt');
    expect(keyOf('/sitemap.xml')).toBe('pages/sitemap.xml');
  });

  it('should keep the page number of a listing after the first', () => {
    expect(keyOf('/fr/auteurs/x?page=3')).toBe('pages/fr/auteurs/x?page=3');
  });

  it('should keep the pathname exactly as URL gives it', () => {
    expect(keyOf('/fr/jeux/caf%C3%A9')).toBe('pages/fr/jeux/caf%C3%A9');
  });

  it.each(['/', '/api/purge', '/fr/jeux?page=1', '/fr/jeux?page=02', '/fr/jeux?page=2&x=1', '/fr/jeux?utm_source=a', '/fr/jeux?players=2'])(
    'should not store %s',
    (path) => expect(keyOf(path)).toBeNull(),
  );
});

describe('servePage', () => {
  it('should serve the stored bytes as they are, gzipped, with the headers the CDN needs', async () => {
    const response = (await fetchPage())!;

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('Content-Encoding')).toBe('gzip');
    expect(response.headers.get('ETag')).toBe(etag);
    expect(response.headers.get('Cloudflare-CDN-Cache-Control')).toBe('public, max-age=2592000, stale-while-revalidate=2592000');
    expect(response.headers.get('Cache-Tag')).toBe('pages');
    expect(response.headers.get('Vary')).toBe('Accept-Encoding');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(stored));
  });

  it('should answer 304 without a body when the visitor already has this version', async () => {
    const response = (await fetchPage('/fr/jeux/catan', { headers: { 'If-None-Match': etag } }))!;

    expect(response.status).toBe(304);
    expect(response.body).toBeNull();
  });

  it('should answer HEAD with the headers of a hit and no body', async () => {
    const response = (await fetchPage('/fr/jeux/catan', { method: 'HEAD' }))!;

    expect(response.status).toBe(200);
    expect(response.headers.get('ETag')).toBe(etag);
    expect(response.headers.get('Content-Encoding')).toBe('gzip');
    expect(response.body).toBeNull();
  });

  it('should answer HEAD for a client that refuses compression like its GET, without Content-Encoding', async () => {
    const response = (await fetchPage('/fr/jeux/catan', { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } }))!;

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Encoding')).toBeNull();
    expect(response.body).toBeNull();
  });

  it('should decompress the page for a client that refuses compression', async () => {
    const response = (await fetchPage('/fr/jeux/catan', { headers: { 'Accept-Encoding': 'identity' } }))!;

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Encoding')).toBeNull();
    expect(await response.text()).toBe(html);
    expect(gunzipSync(stored).toString()).toBe(html);
  });

  it('should leave a POST, a page not stored and a path never stored to the site', async () => {
    expect(await fetchPage('/fr/jeux/catan', { method: 'POST' })).toBeNull();
    expect(await fetchPage('/fr/jeux/inconnu')).toBeNull();
    expect(await fetchPage('/api/purge')).toBeNull();
  });
});
