import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fetchCovers, fetchImages } from '../scripts/lib/wikimedia-images-fetch';
import { USER_AGENT } from '../scripts/lib/wikidata-fetch';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/commons-imageinfo.json', import.meta.url), 'utf8')) as Record<'page' | 'thumbnail', unknown>;

/** Fake Commons server: returns the planned responses in order and records the calls it gets. */
function fakeCommons(...responses: unknown[]) {
  const calls: { url: URL; userAgent: string | null }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(url)), userAgent: new Headers(init?.headers).get('User-Agent') });
    return new Response(JSON.stringify(responses.shift() ?? { query: { pages: [] } }), { status: 200 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
const noWait = async () => {};
const covers = JSON.parse(readFileSync(new URL('./fixtures/wikipedia-covers.json', import.meta.url), 'utf8')) as Record<
  'pageprops' | 'page' | 'thumbnail',
  unknown
>;

describe('fetchImages', () => {
  it('asks Commons for page-sized then list-sized thumbnails, identifying Ludilist', async () => {
    const commons = fakeCommons(fixture.page, fixture.thumbnail);

    const images = await fetchImages(['Nepomuk 280 - Osadníci z Katanu.jpg', 'Deskohraní 08-09-27 212.jpg', 'Does not exist zzz.jpg'], {
      fetch: commons.fetch,
      sleep: noWait,
    });

    expect(commons.calls.map((c) => c.url.searchParams.get('iiurlwidth'))).toEqual(['500', '120']);
    expect(commons.calls[0]?.url.searchParams.get('titles')).toBe(
      'File:Nepomuk 280 - Osadníci z Katanu.jpg|File:Deskohraní 08-09-27 212.jpg|File:Does not exist zzz.jpg',
    );
    expect(commons.calls[0]?.url.searchParams.get('maxlag')).toBe('5');
    expect(commons.calls[0]?.userAgent).toBe(USER_AGENT);
    expect([...images.keys()]).toEqual(['Nepomuk 280 - Osadníci z Katanu.jpg', 'Deskohraní 08-09-27 212.jpg']);
    expect(images.get('Deskohraní 08-09-27 212.jpg')?.thumbnailUrl).toContain('/120px-');
  });

  it('asks for at most 50 files per call', async () => {
    const files = Array.from({ length: 51 }, (_, i) => `F${i}.jpg`);
    const commons = fakeCommons();

    await fetchImages(files, { fetch: commons.fetch, sleep: noWait });

    expect(commons.calls.map((c) => c.url.searchParams.get('titles')?.split('|').length)).toEqual([50, 50, 1, 1]);
  });

  it('finds a file whose name Commons normalized', async () => {
    const page = fixture.page as { query: { pages: { title: string }[] } };
    const normalized = {
      query: { ...page.query, normalized: [{ from: 'File:Nepomuk_280_-_Osadníci_z_Katanu.jpg', to: 'File:Nepomuk 280 - Osadníci z Katanu.jpg' }] },
    };
    const commons = fakeCommons(normalized, fixture.thumbnail);

    const images = await fetchImages(['Nepomuk_280_-_Osadníci_z_Katanu.jpg'], { fetch: commons.fetch, sleep: noWait });

    expect(images.get('Nepomuk_280_-_Osadníci_z_Katanu.jpg')?.credit).toMatchObject({ author: 'Matěj Baťha' });
  });
});

describe('fetchCovers', () => {
  it('takes the box only from articles whose lead image is non-free, following redirects', async () => {
    const wikipedia = fakeCommons(covers.pageprops, covers.page, covers.thumbnail);

    const found = await fetchCovers(['Settlers of Catan', 'Codenames (board game)', 'Monopoly (game)'], { fetch: wikipedia.fetch, sleep: noWait });

    expect(wikipedia.calls.map((c) => [c.url.hostname, c.url.searchParams.get('prop')])).toEqual([
      ['en.wikipedia.org', 'pageprops'],
      ['en.wikipedia.org', 'imageinfo'],
      ['en.wikipedia.org', 'imageinfo'],
    ]);
    expect(wikipedia.calls[1]?.url.searchParams.get('titles')).toBe('File:Catan-2015-boxart.jpg');
    expect([...found.keys()]).toEqual(['Settlers of Catan']);
    expect(found.get('Settlers of Catan')).toEqual({
      imageUrl: expect.stringContaining('upload.wikimedia.org/wikipedia/en/a/a3/Catan-2015-boxart.jpg'),
      thumbnailUrl: expect.stringContaining('/120px-Catan-2015-boxart.jpg'),
      credit: { from: 'wikipedia', pageUrl: 'https://en.wikipedia.org/wiki/File:Catan-2015-boxart.jpg' },
    });
  });

  it('makes no image call when no article has a box', async () => {
    const wikipedia = fakeCommons({ query: { pages: [{ title: 'Monopoly (game)' }] } });

    expect((await fetchCovers(['Monopoly (game)'], { fetch: wikipedia.fetch, sleep: noWait })).size).toBe(0);
    expect(wikipedia.calls).toHaveLength(1);
  });
});
