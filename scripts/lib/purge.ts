import { MAX_PURGE_TAGS } from '../../src/lib/cache';
import { log } from './log';

/** Cloudflare limits how often the cache is purged: past a burst, a few calls a minute. */
const RETRY_WAIT_MS = 15_000;
const MAX_ATTEMPTS = 20;

type PurgeOptions = {
  siteUrl: string;
  token: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  wait?: (ms: number) => Promise<void>;
};

/** Purges the pages carrying one of these cache tags, through the site's `/api/purge`; throws when some could not be purged. */
export async function purgeTags(
  tags: string[],
  { siteUrl, token, fetch = globalThis.fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: PurgeOptions,
): Promise<void> {
  const purge = async (batch: string[]): Promise<number | 'unreachable'> => {
    try {
      const response = await fetch(`${siteUrl}/api/purge`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: batch }),
      });
      return response.status;
    } catch {
      return 'unreachable';
    }
  };
  for (let start = 0; start < tags.length; start += MAX_PURGE_TAGS) {
    const batch = tags.slice(start, start + MAX_PURGE_TAGS);
    for (let attempt = 1; ; attempt++) {
      const status = await purge(batch);
      if (status === 204) break;
      const temporary = status === 'unreachable' || status === 429 || status >= 500;
      if (!temporary || attempt === MAX_ATTEMPTS) throw new Error(`Cache purge failed (${status}) after ${start} of ${tags.length} tags`);
      log.info({ status, purged: start, total: tags.length }, 'Purge delayed, trying again');
      await wait(RETRY_WAIT_MS);
    }
  }
}
