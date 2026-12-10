import { describe, expect, it } from 'vitest';
import { fetchArticles, fetchLinkedItems, sharedImages } from '../scripts/lib/wikipedia-fetch';
import { USER_AGENT } from '../scripts/lib/wikidata-fetch';

/** Fake Wikipedia: answers with a page per title asked for, and records the calls it gets. */
function fakeWikipedia(page: (title: string) => object) {
  const calls: { url: URL; userAgent: string | null }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push({ url: u, userAgent: new Headers(init?.headers).get('User-Agent') });
    return new Response(JSON.stringify({ query: { pages: u.searchParams.get('titles')!.split('|').map(page) } }), { status: 200 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
const noWait = async () => {};
const page = (title: string) => ({ pageid: 42, title, pageprops: { page_image_free: 'Azul.jpg' }, revisions: [{ slots: { main: { content: 'Lead' } } }] });

describe('fetchArticles', () => {
  it('reads the lead section, page id and free lead image of each article, identifying Ludilist', async () => {
    const wikipedia = fakeWikipedia(page);

    const articles = await fetchArticles('de', new Map([['Azul (Spiel)', 'Q44367843']]), { fetch: wikipedia.fetch, sleep: noWait });

    expect(articles).toEqual([{ pageId: 42, title: 'Azul (Spiel)', wiki: 'de', item: 'Q44367843', wikitext: 'Lead', imageFile: 'Azul.jpg' }]);
    const { url, userAgent } = wikipedia.calls[0]!;
    expect(url.hostname).toBe('de.wikipedia.org');
    expect(url.searchParams.get('rvsection')).toBe('0');
    expect(url.searchParams.get('maxlag')).toBe('5');
    expect(userAgent).toBe(USER_AGENT);
  });

  it('asks for at most 50 articles per call and does not follow redirects', async () => {
    const wikipedia = fakeWikipedia(page);

    await fetchArticles('en', new Map(Array.from({ length: 51 }, (_, i) => [`G${i}`, `Q${i}`])), { fetch: wikipedia.fetch, sleep: noWait });

    expect(wikipedia.calls.map((c) => c.url.searchParams.get('titles')?.split('|').length)).toEqual([50, 1]);
    expect(wikipedia.calls[0]!.url.searchParams.has('redirects')).toBe(false);
  });

  it('leaves out missing articles', async () => {
    const wikipedia = fakeWikipedia((title) => ({ title, missing: true }));
    expect(await fetchArticles('fr', new Map([['Azul', 'Q1']]), { fetch: wikipedia.fetch, sleep: noWait })).toEqual([]);
  });
});

describe('sharedImages', () => {
  it('finds the images illustrating several games, but not one shared by the articles of a single game', () => {
    const article = (item: string, imageFile: string) => ({ pageId: 1, title: '', wiki: 'de' as const, item, wikitext: '', imageFile });
    expect(sharedImages([article('Q1', 'Cards.jpg'), article('Q2', 'Cards.jpg'), article('Q3', 'Azul.jpg'), article('Q3', 'Azul.jpg')])).toEqual(
      new Set(['Cards.jpg']),
    );
  });
});

describe('fetchLinkedItems', () => {
  it('should give the Wikidata item of each linked article, through title normalization and redirects', async () => {
    const calls: URL[] = [];
    const fetch = (async (url: string | URL | Request) => {
      calls.push(new URL(String(url)));
      const query = {
        normalized: [{ from: 'kosmos (Verlag)', to: 'Kosmos (Verlag)' }],
        redirects: [{ from: 'Kosmos (Verlag)', to: 'Franckh-Kosmos' }],
        pages: [
          { title: 'Franckh-Kosmos', pageprops: { wikibase_item: 'Q881194' } },
          { title: 'Hasbro', pageprops: { wikibase_item: 'Q501476' } },
          { title: 'Red link', missing: true },
        ],
      };
      return new Response(JSON.stringify({ query }), { status: 200 });
    }) as typeof globalThis.fetch;

    const items = await fetchLinkedItems('de', ['kosmos (Verlag)', 'Hasbro', 'Red link'], { fetch, sleep: noWait });

    expect([...items]).toEqual([
      ['kosmos (Verlag)', 'Q881194'],
      ['Hasbro', 'Q501476'],
    ]);
    expect(calls[0]!.searchParams.get('redirects')).toBe('1');
    expect(calls[0]!.searchParams.get('maxlag')).toBe('5');
  });
});
