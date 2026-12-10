import { describe, expect, it } from 'vitest';
import { fetchEntities, listBoardGames, listExpansions, listGamesWithoutBgg, USER_AGENT } from '../scripts/lib/wikidata-fetch';

/** Fake Wikidata server: returns the planned responses in order and records the calls it gets. */
function fakeWikidata(...responses: Array<[status: number, body: unknown, headers?: Record<string, string>]>) {
  const calls: { url: URL; userAgent: string | null }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(url)), userAgent: new Headers(init?.headers).get('User-Agent') });
    const [status, body, headers] = responses.shift() ?? [500, {}];
    return new Response(JSON.stringify(body), { status, headers });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
const noWait = async () => {};
const entity = (id: string) => ({ id, labels: { en: { language: 'en', value: id } }, claims: {} });

describe('listBoardGames', () => {
  it('asks the query service for items with a BGG id, identifying Ludilist', async () => {
    const wikidata = fakeWikidata([200, { results: { bindings: [{ item: { value: 'http://www.wikidata.org/entity/Q228308' }, bgg: { value: '9209' } }] } }]);

    const rows = await listBoardGames({ fetch: wikidata.fetch, sleep: noWait });

    expect(rows).toEqual([{ item: 'Q228308', bggId: '9209' }]);
    expect(wikidata.calls[0]?.url.searchParams.get('query')).toContain('wdt:P2339');
    expect(wikidata.calls[0]?.userAgent).toBe(USER_AGENT);
  });
});

describe('listGamesWithoutBgg', () => {
  it('asks for the items without a BGG id and returns their ids', async () => {
    const wikidata = fakeWikidata([200, { results: { bindings: [{ item: { value: 'http://www.wikidata.org/entity/Q42' } }] } }]);

    expect(await listGamesWithoutBgg({ fetch: wikidata.fetch, sleep: noWait })).toEqual(['Q42']);
    expect(wikidata.calls[0]?.url.searchParams.get('query')).toContain('NOT EXISTS { ?item wdt:P2339');
  });
});

describe('listExpansions', () => {
  it('should ask for the expansions of board games and return them with their BGG id, if any', async () => {
    const wikidata = fakeWikidata([
      200,
      {
        results: {
          bindings: [
            { item: { value: 'http://www.wikidata.org/entity/Q1' }, bgg: { value: '35704' } },
            { item: { value: 'http://www.wikidata.org/entity/Q2' } },
          ],
        },
      },
    ]);

    expect(await listExpansions({ fetch: wikidata.fetch, sleep: noWait })).toEqual([
      { item: 'Q1', bggId: '35704' },
      { item: 'Q2', bggId: null },
    ]);
    expect(wikidata.calls[0]?.url.searchParams.get('query')).toContain('wdt:P8646 ?base');
  });
});

describe('fetchEntities', () => {
  it('asks for at most 50 entities per call', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `Q${i + 1}`);
    const wikidata = fakeWikidata(
      [200, { entities: Object.fromEntries(ids.slice(0, 50).map((id) => [id, entity(id)])) }],
      [200, { entities: { Q51: entity('Q51') } }],
    );

    const entities = await fetchEntities(ids, { fetch: wikidata.fetch, sleep: noWait });

    expect(wikidata.calls.map((c) => c.url.searchParams.get('ids')?.split('|').length)).toEqual([50, 1]);
    expect(wikidata.calls[0]?.url.searchParams.get('maxlag')).toBe('5');
    expect(wikidata.calls[0]?.url.searchParams.get('props')).toBe('labels|aliases|claims|sitelinks');
    expect(entities.size).toBe(51);
  });

  it('waits and retries when Wikidata asks bots to slow down (maxlag)', async () => {
    const wikidata = fakeWikidata([200, { error: { code: 'maxlag' } }], [429, {}], [200, { entities: { Q1: entity('Q1') } }]);

    const entities = await fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: noWait });

    expect(wikidata.calls).toHaveLength(3);
    expect(entities.get('Q1')?.id).toBe('Q1');
  });

  it('leaves out entities Wikidata reports as missing', async () => {
    const wikidata = fakeWikidata([200, { entities: { Q1: entity('Q1'), Q2: { id: 'Q2', missing: '' } } }]);

    const entities = await fetchEntities(['Q1', 'Q2'], { fetch: wikidata.fetch, sleep: noWait });

    expect([...entities.keys()]).toEqual(['Q1']);
  });

  it("should not wait for the query service's lag, which only concerns edits", async () => {
    const waits: number[] = [];
    const wikidata = fakeWikidata([200, { error: { code: 'maxlag', type: 'wikibase-queryservice', lag: 13 } }], [200, { entities: { Q1: entity('Q1') } }]);

    const entities = await fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: async (ms) => void waits.push(ms) });

    expect(entities.get('Q1')?.id).toBe('Q1');
    expect(waits).toEqual([]);
    expect(wikidata.calls.map((c) => c.url.searchParams.get('maxlag'))).toEqual(['5', null]);
  });

  it('should still wait for database lag', async () => {
    const waits: number[] = [];
    const wikidata = fakeWikidata([200, { error: { code: 'maxlag', type: 'db', lag: 6 } }], [200, { entities: { Q1: entity('Q1') } }]);

    await fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: async (ms) => void waits.push(ms) });

    expect(waits).toHaveLength(1);
    expect(wikidata.calls.map((c) => c.url.searchParams.get('maxlag'))).toEqual(['5', '5']);
  });

  it('should ask with maxlag again on the next batch after skipping the query service lag', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `Q${i + 1}`);
    const wikidata = fakeWikidata(
      [200, { error: { code: 'maxlag', type: 'wikibase-queryservice', lag: 13 } }],
      [200, { entities: { Q1: entity('Q1') } }],
      [200, { entities: { Q51: entity('Q51') } }],
    );

    await fetchEntities(ids, { fetch: wikidata.fetch, sleep: noWait });

    expect(wikidata.calls.map((c) => c.url.searchParams.get('maxlag'))).toEqual(['5', null, '5']);
  });

  it('should give up once it has waited 30 minutes in all', async () => {
    const waits: number[] = [];
    const wikidata = fakeWikidata();

    await expect(fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: async (ms) => void waits.push(ms) })).rejects.toThrow('500');

    const waited = waits.reduce((a, b) => a + b, 0);
    expect(waited).toBeLessThanOrEqual(30 * 60_000);
    expect(waited + 120_000).toBeGreaterThan(30 * 60_000);
    expect(wikidata.calls).toHaveLength(waits.length + 1);
  });

  it('should outlast a lag episode of more than 10 minutes', async () => {
    const lagging = Array.from({ length: 12 }, () => [200, { error: { code: 'maxlag' } }] as [number, unknown]);
    const wikidata = fakeWikidata(...lagging, [200, { entities: { Q1: entity('Q1') } }]);

    const entities = await fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: noWait });

    expect(entities.get('Q1')?.id).toBe('Q1');
    expect(wikidata.calls).toHaveLength(13);
  });

  it('should keep doubling its waits when Retry-After stays short, as a lag episode can last minutes', async () => {
    const waits: number[] = [];
    const lagging = Array.from({ length: 9 }, () => [200, { error: { code: 'maxlag' } }, { 'Retry-After': '5' }] as [number, unknown, Record<string, string>]);
    const wikidata = fakeWikidata(...lagging, [200, { entities: { Q1: entity('Q1') } }]);

    await fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: async (ms) => void waits.push(ms) });

    expect(waits).toEqual([5_000, 5_000, 8_000, 16_000, 32_000, 64_000, 120_000, 120_000, 120_000]);
  });

  it('should never wait more than 2 minutes between attempts', async () => {
    const waits: number[] = [];
    const wikidata = fakeWikidata();

    await expect(fetchEntities(['Q1'], { fetch: wikidata.fetch, sleep: async (ms) => void waits.push(ms) })).rejects.toThrow();

    expect(Math.max(...waits)).toBe(120_000);
  });
});
