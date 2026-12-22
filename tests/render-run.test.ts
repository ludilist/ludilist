import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gzipPage, md5Hex, type PageStore } from '../scripts/lib/page-store';
import { runRender } from '../scripts/lib/render-run';

/** A store kept in memory, recording each write, with its purge marker. */
function memoryStore(initial: Record<string, string> = {}) {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  for (const [key, html] of Object.entries(initial)) objects.set(key, { body: gzipPage(Buffer.from(html)), contentType: 'text/html' });
  const puts: string[] = [];
  const store: PageStore = {
    list: async () => new Map([...objects].map(([key, { body }]) => [key, md5Hex(body)])),
    put: async (key, body, contentType) => {
      puts.push(key);
      objects.set(key, { body, contentType });
    },
    remove: async (keys) => keys.forEach((key) => objects.delete(key)),
    readCommit: async () => null,
    writeCommit: async () => {},
    purgePending: async () => marker.pending,
    setPurgePending: async (pending) => void (marker.pending = pending),
  };
  const marker = { pending: false };
  return { store, objects, puts, marker };
}

/** A site answering each path with its page, or with the status given for it. */
function site(pages: Record<string, string | number>) {
  const requests: { path: string; acceptEncoding: string | null }[] = [];
  const fetchPage = async (path: string, init?: RequestInit) => {
    requests.push({ path, acceptEncoding: new Headers(init?.headers).get('Accept-Encoding') });
    const page = pages[path];
    if (typeof page === 'number') return new Response('failed', { status: page });
    return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  };
  return { fetchPage, requests };
}

function run(store: PageStore, pages: Record<string, string | number>, allowDeletions = false) {
  let purges = 0;
  const { fetchPage, requests } = site(pages);
  const report = runRender({ addresses: Object.keys(pages), fetchPage, store, allowDeletions, purge: async () => void purges++ });
  return { report, requests, purges: () => purges };
}

const hundredPages = () => Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`/fr/jeux/jeu-${i}`, `<p>${i}</p>`]));
const storedAs = (pages: Record<string, string>) =>
  Object.fromEntries(Object.entries(pages).map(([path, html]) => [`pages${path}`, html]));

describe('gzipPage', () => {
  it('should give the same bytes for the same page, so an unchanged page keeps its MD5', () => {
    const page = Buffer.from('<!doctype html><title>Catan</title>');

    expect(gzipPage(page).equals(gzipPage(page))).toBe(true);
    expect(gunzipSync(gzipPage(page)).toString()).toBe(page.toString());
  });

  it('should write the same gzip header on every machine: no file name, no time, unix', () => {
    expect([...gzipPage(Buffer.from('<p>Catan</p>')).subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3]);
  });

  it('should give the same bytes as on any other machine, so switching machines rewrites no page', () => {
    expect(md5Hex(gzipPage(Buffer.from('<p>Catan</p>')))).toBe('9cc3c4dd8677445a3736a7944a3e339b');
  });
});

describe('runRender', () => {
  it('should write every page on a first run, gzipped with its content type, and purge once', async () => {
    const { store, objects } = memoryStore();
    const { report, requests, purges } = run(store, { '/fr/jeux/catan': '<p>Catan</p>', '/fr/jeux?page=2': '<p>2</p>' });

    expect(await report).toMatchObject({ rendered: 2, written: 2, removed: 0, unchanged: 0, errors: 0 });
    expect(gunzipSync(objects.get('pages/fr/jeux/catan')!.body).toString()).toBe('<p>Catan</p>');
    expect(objects.get('pages/fr/jeux?page=2')!.contentType).toBe('text/html; charset=utf-8');
    expect(requests.every((r) => r.acceptEncoding === 'identity')).toBe(true);
    expect(purges()).toBe(1);
  });

  it('should write nothing and not purge when no page changed', async () => {
    const pages = { '/fr/jeux/catan': '<p>Catan</p>', '/en/games/catan': '<p>Catan</p>' };
    const { store, puts } = memoryStore(storedAs(pages));
    const { report, purges } = run(store, pages);

    expect(await report).toMatchObject({ rendered: 2, written: 0, removed: 0, unchanged: 2, errors: 0 });
    expect(puts).toEqual([]);
    expect(purges()).toBe(0);
  });

  it('should write only the page that changed', async () => {
    const { store, puts } = memoryStore(storedAs({ '/fr/jeux/catan': '<p>Catan</p>', '/fr/jeux/azul': '<p>Azul</p>' }));
    const { report, purges } = run(store, { '/fr/jeux/catan': '<p>Catan, 2nd edition</p>', '/fr/jeux/azul': '<p>Azul</p>' });

    expect(await report).toMatchObject({ written: 1, unchanged: 1 });
    expect(puts).toEqual(['pages/fr/jeux/catan']);
    expect(purges()).toBe(1);
  });

  it('should remove a stored page whose address is gone', async () => {
    const pages = hundredPages();
    const { store, objects } = memoryStore(storedAs({ ...pages, '/fr/jeux/retire': '<p>gone</p>' }));
    const { report, purges } = run(store, pages);

    expect(await report).toMatchObject({ written: 0, removed: 1, unchanged: 100 });
    expect(objects.has('pages/fr/jeux/retire')).toBe(false);
    expect(purges()).toBe(1);
  });

  it('should keep the stored page of an address that fails, and count it as an error', async () => {
    const { store, objects, puts } = memoryStore(storedAs({ '/fr/jeux/catan': '<p>Catan</p>' }));
    const { report } = run(store, { '/fr/jeux/catan': 500, '/fr/jeux/azul': '<p>Azul</p>' });

    expect(await report).toMatchObject({ rendered: 1, written: 1, removed: 0, errors: 1 });
    expect(puts).toEqual(['pages/fr/jeux/azul']);
    expect(objects.has('pages/fr/jeux/catan')).toBe(true);
  });

  it('should count an address the site does not answer as an error', async () => {
    const { store } = memoryStore();
    const fetchPage = async (path: string) => {
      if (path === '/fr/jeux/catan') throw new TypeError('fetch failed');
      return new Response('<p>Azul</p>');
    };

    const report = await runRender({ addresses: ['/fr/jeux/catan', '/fr/jeux/azul'], fetchPage, store, allowDeletions: false, purge: async () => {} });

    expect(report).toMatchObject({ rendered: 1, written: 1, errors: 1 });
  });

  it('should count a page that could not be stored as an error, and still store and purge the others', async () => {
    const { store, objects } = memoryStore();
    const put = store.put;
    store.put = async (key, body, contentType) => {
      if (key === 'pages/fr/jeux/catan') throw new Error('bucket unavailable');
      await put(key, body, contentType);
    };
    const { report, purges } = run(store, { '/fr/jeux/catan': '<p>Catan</p>', '/fr/jeux/azul': '<p>Azul</p>' });

    expect(await report).toMatchObject({ rendered: 1, written: 1, errors: 1 });
    expect([...objects.keys()]).toEqual(['pages/fr/jeux/azul']);
    expect(purges()).toBe(1);
  });

  it('should count a page whose body could not be read as an error, and still store and purge the others', async () => {
    const { store, objects } = memoryStore();
    let purges = 0;
    const fetchPage = async (path: string) => {
      if (path !== '/fr/jeux/catan') return new Response('<p>Azul</p>');
      const body = new ReadableStream({ pull: (controller) => controller.error(new Error('connection reset')) });
      return new Response(body);
    };

    const report = await runRender({ addresses: ['/fr/jeux/catan', '/fr/jeux/azul'], fetchPage, store, allowDeletions: false, purge: async () => void purges++ });

    expect(report).toMatchObject({ rendered: 1, written: 1, errors: 1 });
    expect([...objects.keys()]).toEqual(['pages/fr/jeux/azul']);
    expect(purges).toBe(1);
  });

  it('should mark a purge as pending before its first write, and clear the mark once purged', async () => {
    const { store, marker } = memoryStore();
    const put = store.put;
    const pendingAtFirstPut: boolean[] = [];
    store.put = async (key, body, contentType) => {
      pendingAtFirstPut.push(marker.pending);
      await put(key, body, contentType);
    };

    await run(store, { '/fr/jeux/catan': '<p>Catan</p>' }).report;

    expect(pendingAtFirstPut).toEqual([true]);
    expect(marker.pending).toBe(false);
  });

  it('should leave the purge pending when the purge fails, so that the next run purges even if nothing changed', async () => {
    const pages = { '/fr/jeux/catan': '<p>Catan</p>' };
    const { store, marker } = memoryStore();
    const failing = runRender({
      addresses: Object.keys(pages),
      fetchPage: site(pages).fetchPage,
      store,
      allowDeletions: false,
      purge: () => Promise.reject(new Error('purge refused')),
    });

    await expect(failing).rejects.toThrow('purge refused');
    expect(marker.pending).toBe(true);

    const { report, purges } = run(store, pages);
    expect(await report).toMatchObject({ written: 0, unchanged: 1 });
    expect(purges()).toBe(1);
    expect(marker.pending).toBe(false);
  });

  it('should mark a purge as pending before removing pages', async () => {
    const pages = hundredPages();
    const { store, marker } = memoryStore(storedAs({ ...pages, '/fr/jeux/retire': '<p>gone</p>' }));
    const remove = store.remove;
    let pendingAtRemove = false;
    store.remove = async (keys) => {
      pendingAtRemove = marker.pending;
      await remove(keys);
    };

    await run(store, pages).report;

    expect(pendingAtRemove).toBe(true);
    expect(marker.pending).toBe(false);
  });

  it('should leave no purge pending when nothing changed', async () => {
    const pages = { '/fr/jeux/catan': '<p>Catan</p>' };
    const { store, marker } = memoryStore(storedAs(pages));

    await run(store, pages).report;

    expect(marker.pending).toBe(false);
  });

  it('should refuse an empty list of addresses before writing anything', async () => {
    const { store, objects } = memoryStore(storedAs({ '/fr/jeux/catan': '<p>Catan</p>' }));
    const { report, purges } = run(store, {});

    await expect(report).rejects.toThrow();
    expect(objects.size).toBe(1);
    expect(purges()).toBe(0);
  });

  it('should refuse a list of addresses less than half the size of the store', async () => {
    const pages = hundredPages();
    const { store, puts, objects } = memoryStore(storedAs(pages));
    const half = Object.fromEntries(Object.entries(pages).slice(0, 49));

    await expect(run(store, half, true).report).rejects.toThrow();
    expect(puts).toEqual([]);
    expect(objects.size).toBe(100);
  });

  it('should refuse to remove more than 5% of the stored pages unless deletions are allowed', async () => {
    const pages = hundredPages();
    const kept = Object.fromEntries(Object.entries(pages).slice(6));

    const refused = memoryStore(storedAs(pages));
    await expect(run(refused.store, kept).report).rejects.toThrow();
    expect(refused.objects.size).toBe(100);

    const allowed = memoryStore(storedAs(pages));
    expect(await run(allowed.store, kept, true).report).toMatchObject({ removed: 6 });
    expect(allowed.objects.size).toBe(94);
  });

  it('should refuse an address the store cannot hold', async () => {
    const { store } = memoryStore();

    await expect(run(store, { '/api/purge': '<p>no</p>' }).report).rejects.toThrow('/api/purge');
  });
});
