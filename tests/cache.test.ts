import { describe, expect, it } from 'vitest';
import type { CacheOptions } from 'astro';
import { cachePage, creditPageTags, gamePageTags, isPurgeAuthorized, purgeTagsOf, SITE_TAG } from '../src/lib/cache';

describe('cachePage', () => {
  const recorded = () => {
    const calls: CacheOptions[] = [];
    return { calls, cache: { set: (options: CacheOptions) => void calls.push(options) } };
  };

  it('should keep a page for 30 days, then serve it for 30 more while it is rendered again, tagged so one purge empties the whole site', () => {
    const { calls, cache } = recorded();

    cachePage(cache, ['games', 'game:1']);

    expect(calls).toEqual([{ maxAge: 2_592_000, swr: 2_592_000, tags: [SITE_TAG, 'games', 'game:1'] }]);
  });

  it('should tag a page without tags of its own with the site tag', () => {
    const { calls, cache } = recorded();

    cachePage(cache);

    expect(calls[0]?.tags).toEqual([SITE_TAG]);
  });
});

describe('isPurgeAuthorized', () => {
  const secret = 'a'.repeat(64);

  it('should accept the secret given as a bearer token', async () => {
    expect(await isPurgeAuthorized(`Bearer ${secret}`, secret)).toBe(true);
  });

  it('should refuse another token, of the same length or not', async () => {
    expect(await isPurgeAuthorized(`Bearer ${'b'.repeat(64)}`, secret)).toBe(false);
    expect(await isPurgeAuthorized('Bearer a', secret)).toBe(false);
  });

  it('should refuse a missing or malformed header', async () => {
    expect(await isPurgeAuthorized(null, secret)).toBe(false);
    expect(await isPurgeAuthorized(secret, secret)).toBe(false);
    expect(await isPurgeAuthorized(`Basic ${secret}`, secret)).toBe(false);
  });

  it('should refuse everything while no secret is set', async () => {
    expect(await isPurgeAuthorized('Bearer ', undefined)).toBe(false);
    expect(await isPurgeAuthorized('Bearer ', '')).toBe(false);
  });
});

describe('page tags', () => {
  it('should tag a game page with every game it shows', () => {
    const game = { id: 1, baseGame: { id: 2 }, series: { id: 3 }, expansions: [{ id: 4 }], boxes: [{ id: 5 }] };

    expect(gamePageTags(game)).toEqual(['game:1', 'game:2', 'game:3', 'game:4', 'game:5']);
  });

  it('should tag a game page without linked games with its own id only', () => {
    expect(gamePageTags({ id: 1, baseGame: null, series: null, expansions: [], boxes: [] })).toEqual(['game:1']);
  });

  it('should tag a designer or publisher page with its id and each game it lists, once', () => {
    expect(creditPageTags('designer', 7, [{ id: 1 }, { id: 2 }, { id: 1 }])).toEqual(['person:7', 'game:1', 'game:2']);
    expect(creditPageTags('publisher', 7, [{ id: 1 }])).toEqual(['publisher:7', 'game:1']);
  });
});

describe('purgeTagsOf', () => {
  it('should empty the whole site when the request has no body', () => {
    expect(purgeTagsOf('')).toEqual([SITE_TAG]);
  });

  it('should purge only the tags the body lists', () => {
    const tags = ['games', 'sitemaps', 'game:1', 'person:2', 'publisher:3'];

    expect(purgeTagsOf(JSON.stringify({ tags }))).toEqual(tags);
  });

  it('should refuse a body that is not a list of 1 to 100 known tags', () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `game:${i}`);
    for (const body of [
      'not json',
      'null',
      '{}',
      '{"tags":"games"}',
      ...[[], [1], ['game:x'], ['game:1,pages'], tooMany].map((tags) => JSON.stringify({ tags })),
    ])
      expect(purgeTagsOf(body), body.slice(0, 40)).toBeNull();
  });
});
