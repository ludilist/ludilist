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

/** Purges every page of the site, through `/api/purge` with no body, again while the refusal is temporary; throws when it could not be done. */
export async function purgeSite({
  siteUrl,
  token,
  fetch = globalThis.fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: PurgeOptions): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const status = await fetch(`${siteUrl}/api/purge`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).then(
      (response) => response.status,
      () => 'unreachable' as const,
    );
    if (status === 204) return;
    const temporary = status === 'unreachable' || status === 429 || status >= 500;
    if (!temporary || attempt === MAX_ATTEMPTS) throw new Error(`Cache purge failed (${status})`);
    log.info({ status }, 'Purge delayed, trying again');
    await wait(RETRY_WAIT_MS);
  }
}
