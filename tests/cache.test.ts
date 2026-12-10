import { describe, expect, it } from 'vitest';
import type { CacheOptions } from 'astro';
import { cachePage, isPurgeAuthorized, SITE_TAG } from '../src/lib/cache';

describe('cachePage', () => {
  const recorded = () => {
    const calls: CacheOptions[] = [];
    return { calls, cache: { set: (options: CacheOptions) => void calls.push(options) } };
  };

  it('should keep a page for a week, tagged so one purge empties the whole site', () => {
    const { calls, cache } = recorded();

    cachePage(cache, ['games', 'game:1']);

    expect(calls).toEqual([{ maxAge: 604_800, swr: 86_400, tags: [SITE_TAG, 'games', 'game:1'] }]);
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
