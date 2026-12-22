import { describe, expect, it } from 'vitest';
import { purgeSite, purgeTags } from '../scripts/lib/purge';

/** A site answering each purge with the next status, then 204, and a clock that only counts the waits. */
function site(...statuses: (number | 'unreachable')[]) {
  const sent: { url: string; authorization: string | null; tags: string[] }[] = [];
  const waits: number[] = [];
  return {
    sent,
    waits,
    options: {
      siteUrl: 'https://site.example',
      token: 'secret',
      fetch: async (url: string, init: RequestInit) => {
        sent.push({ url, authorization: new Headers(init.headers).get('Authorization'), tags: JSON.parse(String(init.body)).tags });
        const status = statuses.shift() ?? 204;
        if (status === 'unreachable') throw new TypeError('fetch failed');
        return new Response(null, { status });
      },
      wait: async (ms: number) => void waits.push(ms),
    },
  };
}

describe('purgeTags', () => {
  it('should send the tags to the purge address, 100 at a time', async () => {
    const { sent, waits, options } = site();
    const tags = Array.from({ length: 250 }, (_, i) => `game:${i}`);

    await purgeTags(tags, options);

    expect(sent.map((s) => s.tags.length)).toEqual([100, 100, 50]);
    expect(sent.flatMap((s) => s.tags)).toEqual(tags);
    expect(sent[0]).toMatchObject({ url: 'https://site.example/api/purge', authorization: 'Bearer secret' });
    expect(waits).toEqual([]);
  });

  it('should send nothing when no page changed', async () => {
    const { sent, options } = site();

    await purgeTags([], options);

    expect(sent).toEqual([]);
  });

  it('should wait and send the same tags again when Cloudflare limits purges, or the site does not answer', async () => {
    const { sent, waits, options } = site(429, 503, 'unreachable');

    await purgeTags(['game:1'], options);

    expect(sent.map((s) => s.tags)).toEqual([['game:1'], ['game:1'], ['game:1'], ['game:1']]);
    expect(waits).toHaveLength(3);
  });

  it('should stop at once when the purge is refused for good', async () => {
    const { sent, options } = site(401);

    await expect(purgeTags(['game:1'], options)).rejects.toThrow('401');
    expect(sent).toHaveLength(1);
  });

  it('should give up after many refusals of the same tags', async () => {
    const { options } = site(...Array<number>(100).fill(429));

    await expect(purgeTags(['game:1'], options)).rejects.toThrow('429');
  });
});

describe('purgeSite', () => {
  it('should ask the site to purge every page with an empty request, again while Cloudflare limits purges', async () => {
    const sent: { url: string; method?: string; authorization: string | null; body: unknown }[] = [];
    const statuses = [429, 204];
    const waits: number[] = [];

    await purgeSite({
      siteUrl: 'https://site.example',
      token: 'secret',
      fetch: async (url, init) => {
        sent.push({ url, method: init.method, authorization: new Headers(init.headers).get('Authorization'), body: init.body });
        return new Response(null, { status: statuses.shift() });
      },
      wait: async (ms) => void waits.push(ms),
    });

    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ url: 'https://site.example/api/purge', method: 'POST', authorization: 'Bearer secret', body: undefined });
    expect(waits).toHaveLength(1);
  });

  it('should stop at once when the purge is refused for good', async () => {
    const options = { siteUrl: 'https://site.example', token: 'secret', fetch: async () => new Response(null, { status: 401 }), wait: async () => {} };

    await expect(purgeSite(options)).rejects.toThrow('401');
  });
});
