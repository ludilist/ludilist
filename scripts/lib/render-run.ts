import { pageKey } from '../../src/lib/stored-pages';
import { log } from './log';
import { gzipPage, md5Hex, type PageStore } from './page-store';

/** A run listing fewer pages than this share of the store is taken for a broken address list, not a smaller site. */
const MIN_LISTED_SHARE = 0.5;
/** Past this share of the store, removals wait for a run that allows them, in case they are a mistake. */
const MAX_REMOVED_SHARE = 0.05;
const PARALLEL_FETCHES = 8;

export type RenderOptions = {
  addresses: string[];
  fetchPage: (path: string, init: RequestInit) => Promise<Response>;
  store: PageStore;
  allowDeletions: boolean;
  purge: () => Promise<void>;
};

export type RenderReport = { rendered: number; written: number; removed: number; unchanged: number; errors: number; ms: number };

function keyOf(address: string): string {
  const key = pageKey(new URL(address, 'http://localhost'));
  if (key === null) throw new Error(`No stored page for ${address}`);
  return key;
}

/**
 * Renders every address and stores the pages that changed, compared by the MD5 of their gzipped body; removes the
 * stored pages no longer listed, then purges the cache if anything changed, or if an earlier run changed pages and
 * stopped before its purge. A page that fails keeps its stored copy and counts as an error: the caller exits 1 when
 * there is one. Throws before any write when the list looks wrong.
 */
export async function runRender({ addresses, fetchPage, store, allowDeletions, purge }: RenderOptions): Promise<RenderReport> {
  const started = Date.now();
  const pages = addresses.map((address) => ({ address, key: keyOf(address) }));
  const stored = await store.list();

  if (pages.length === 0) throw new Error('No page to render');
  if (stored.size > 0 && pages.length < stored.size * MIN_LISTED_SHARE) {
    throw new Error(`Only ${pages.length} pages listed for ${stored.size} stored`);
  }
  const listed = new Set(pages.map(({ key }) => key));
  const removals = [...stored.keys()].filter((key) => !listed.has(key));
  if (removals.length > stored.size * MAX_REMOVED_SHARE && !allowDeletions) {
    throw new Error(`${removals.length} of ${stored.size} stored pages would be removed: allow deletions to go on`);
  }

  const purgePending = await store.purgePending();
  let marked: Promise<void> | undefined = purgePending ? Promise.resolve() : undefined;
  const markPurgePending = () => (marked ??= store.setPurgePending(true));

  const report = { rendered: 0, written: 0, removed: 0, unchanged: 0, errors: 0 };
  const render = async ({ address, key }: (typeof pages)[number]) => {
    const response = await fetchPage(address, { headers: { 'Accept-Encoding': 'identity' } }).catch(() => null);
    if (response?.status !== 200) {
      report.errors++;
      log.warn({ status: response?.status ?? 'unreachable', path: address }, 'Page not rendered');
      return;
    }
    try {
      const body = gzipPage(new Uint8Array(await response.arrayBuffer()));
      if (stored.get(key) === md5Hex(body)) {
        report.rendered++;
        report.unchanged++;
        return;
      }
      await markPurgePending();
      await store.put(key, body, response.headers.get('Content-Type') ?? 'text/html; charset=utf-8');
      report.rendered++;
      report.written++;
    } catch (error) {
      report.errors++;
      log.warn({ path: address, error: (error as Error).message }, 'Page not stored');
    }
  };
  let next = 0;
  const worker = async () => {
    while (next < pages.length) await render(pages[next++]);
  };
  await Promise.all(Array.from({ length: PARALLEL_FETCHES }, worker));

  if (removals.length > 0) {
    await markPurgePending();
    await store.remove(removals);
  }
  report.removed = removals.length;
  if (purgePending || report.written + report.removed > 0) {
    await purge();
    await store.setPurgePending(false);
  }

  const result = { ...report, ms: Date.now() - started };
  log.info(result, 'Pages rendered');
  return result;
}
