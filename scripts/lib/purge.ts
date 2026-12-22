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

/** Sends one purge to the site's `/api/purge`, again while the refusal is temporary; `progress` describes it in logs and errors. */
async function sendPurge(
  tags: string[] | null,
  progress: Record<string, number>,
  { siteUrl, token, fetch = globalThis.fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: PurgeOptions,
): Promise<void> {
  const init: RequestInit =
    tags === null
      ? { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      : { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tags }) };
  for (let attempt = 1; ; attempt++) {
    const status = await fetch(`${siteUrl}/api/purge`, init).then(
      (response) => response.status,
      () => 'unreachable' as const,
    );
    if (status === 204) return;
    const temporary = status === 'unreachable' || status === 429 || status >= 500;
    if (!temporary || attempt === MAX_ATTEMPTS) throw new Error(`Cache purge failed (${status}) ${JSON.stringify(progress)}`);
    log.info({ status, ...progress }, 'Purge delayed, trying again');
    await wait(RETRY_WAIT_MS);
  }
}

/** Purges the pages carrying one of these cache tags, through the site's `/api/purge`; throws when some could not be purged. */
export async function purgeTags(tags: string[], options: PurgeOptions): Promise<void> {
  for (let start = 0; start < tags.length; start += MAX_PURGE_TAGS) {
    await sendPurge(tags.slice(start, start + MAX_PURGE_TAGS), { purged: start, total: tags.length }, options);
  }
}

/** Purges every page of the site, through `/api/purge` with no body; throws when the purge could not be done. */
export async function purgeSite(options: PurgeOptions): Promise<void> {
  await sendPurge(null, {}, options);
}
