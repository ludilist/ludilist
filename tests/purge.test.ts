import { describe, expect, it } from 'vitest';
import { purgeSite } from '../scripts/lib/purge';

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
