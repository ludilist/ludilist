import { describe, expect, it } from 'vitest';
import type { CacheOptions } from 'astro';
import { cachePage, isPurgeAuthorized, purgeTagsOf, SITE_TAG } from '../src/lib/cache';

describe('cachePage', () => {
  const recorded = () => {
    const calls: CacheOptions[] = [];
    return { calls, cache: { set: (options: CacheOptions) => void calls.push(options) } };
  };

  it('should keep a page for 30 days, then serve it for 30 more while it is rendered again, tagged so one purge empties the whole site', () => {
    const { calls, cache } = recorded();

    cachePage(cache);

    expect(calls).toEqual([{ maxAge: 2_592_000, swr: 2_592_000, tags: [SITE_TAG] }]);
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

describe('purgeTagsOf', () => {
  it('should empty the whole site when the request has no body', () => {
    expect(purgeTagsOf('')).toEqual([SITE_TAG]);
  });

  it('should refuse any body, as only the whole site can be purged', () => {
    for (const body of ['not json', 'null', '{}', '{"tags":["game:1"]}', '{"tags":["pages"]}', ' '])
      expect(purgeTagsOf(body), body).toBeNull();
  });
});
