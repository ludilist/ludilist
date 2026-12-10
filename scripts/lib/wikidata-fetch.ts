import type { WikidataEntity } from '../../src/lib/wikidata/parse';
import { log } from './log';

const API = 'https://www.wikidata.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
/** Wikimedia asks every client to identify itself with a way to reach its maintainers. */
export const USER_AGENT = 'Ludilist/1.0 (https://ludilist.com; https://github.com/ludilist/ludilist)';
/** Pause between two calls: requests are sequential, as Wikimedia asks of bots. */
export const DELAY_MS = 1_000;
const BATCH_SIZE = 50; // maximum number of ids per wbgetentities call
// Up to 30 minutes of waiting in all: a Wikidata lag episode can outlast 10 minutes, and giving up loses the import.
const MAX_WAIT_MS = 30 * 60_000;
const MAX_DELAY_MS = 120_000;
const RETRYABLE = [429, 500, 502, 503, 504];

/** Types kept as games, and types left out even when combined with one of them (expansions, traditional games). */
const KEPT_TYPES = [
  'Q131436', // board game
  'Q142714', // card game
  'Q3244175', // tabletop game
  'Q4931403', // board wargame
  'Q1509934', // children's game
  'Q1515156', // dice game
  'Q1783817', // cooperative board game
  'Q573573', // abstract strategy game
  'Q3177859', // dedicated deck card game
  'Q1501543', // wargame
  'Q1272194', // tile-based game
  'Q734698', // collectible card game
  'Q839864', // party game
  'Q1150710', // strategy game
  'Q1191150', // trick-taking game
];
const EXCLUDED_TYPES = [
  'Q60474521', // board game expansion
  'Q299191', // chess variant
  'Q985834', // shogi variant
  'Q267989', // mancala
  'Q14947863', // parlour game
];

const GAMES_QUERY = `SELECT ?item ?bgg WHERE {
  ?item wdt:P2339 ?bgg .
  FILTER EXISTS { VALUES ?kept { ${KEPT_TYPES.map((q) => `wd:${q}`).join(' ')} } ?item wdt:P31 ?kept }
  FILTER NOT EXISTS { VALUES ?excluded { ${EXCLUDED_TYPES.map((q) => `wd:${q}`).join(' ')} } ?item wdt:P31 ?excluded }
}`;

// Also left out among items without a BGG id: what that id would otherwise have ruled out.
const EXCLUDED_WITHOUT_BGG = [
  ...EXCLUDED_TYPES,
  'Q7889', // video game
  'Q19272838', // board video game
  'Q1643932', // tabletop role-playing game
  'Q3331189', // edition of a game
];

// Filtering on what these items hold is left to `isPublishedGame`: in SPARQL, it makes the query time out.
const GAMES_WITHOUT_BGG_QUERY = `SELECT DISTINCT ?item WHERE {
  VALUES ?kept { ${KEPT_TYPES.map((q) => `wd:${q}`).join(' ')} }
  ?item wdt:P31 ?kept .
  FILTER NOT EXISTS { VALUES ?excluded { ${EXCLUDED_WITHOUT_BGG.map((q) => `wd:${q}`).join(' ')} } ?item wdt:P31 ?excluded }
  FILTER NOT EXISTS { ?item wdt:P2339 ?bgg }
}`;

// Expansions (P8646 "expansion of") of a game the import keeps, whatever their own type: many are typed only
// "board game expansion", which the games queries leave out. Video game and role-playing expansions have another base.
const EXPANSIONS_QUERY = `SELECT ?item ?bgg WHERE {
  ?item wdt:P8646 ?base .
  FILTER EXISTS { VALUES ?kept { ${KEPT_TYPES.map((q) => `wd:${q}`).join(' ')} } ?base wdt:P31 ?kept }
  FILTER NOT EXISTS { VALUES ?excluded { ${EXCLUDED_TYPES.map((q) => `wd:${q}`).join(' ')} } ?base wdt:P31 ?excluded }
  OPTIONAL { ?item wdt:P2339 ?bgg }
}`;

export type Options = {
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
};

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * JSON of a GET call to a Wikimedia API, retrying on overload (including the API's `maxlag` error) after the delay it
 * asks for, else a growing one, for up to 30 minutes in all. Wikidata also reports the query service's lag as `maxlag`:
 * that lag only concerns edits, which feed the query service, so this read is then sent again at once without `maxlag`.
 */
export async function getJson(url: URL, { fetch = globalThis.fetch, sleep = wait }: Options): Promise<unknown> {
  let target = url;
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(target, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    const body = res.status === 200 ? ((await res.json()) as { error?: { code?: string; lag?: number; type?: string } }) : undefined;
    const overloaded = RETRYABLE.includes(res.status) || body?.error?.code === 'maxlag';
    if (body && !overloaded) return body;
    if (body?.error?.code === 'maxlag' && body.error.type === 'wikibase-queryservice' && target.searchParams.has('maxlag')) {
      log.info({ host: url.host, lag: body.error.lag, lagType: body.error.type }, 'Query service lag only, reading again without maxlag');
      target = new URL(url);
      target.searchParams.delete('maxlag');
      continue;
    }
    // Never sooner than Wikimedia asks (Retry-After, usually 5 s with maxlag), and longer and longer while the
    // overload lasts: a lag episode can outlast many 5-second waits.
    const asked = Number(res.headers.get('Retry-After')) * 1_000 || 0;
    const delay = Math.max(asked, Math.min(DELAY_MS * 2 ** attempt, MAX_DELAY_MS));
    if (overloaded && waited + delay <= MAX_WAIT_MS) {
      log.warn(
        { host: url.host, status: res.status, lag: body?.error?.lag, lagType: body?.error?.type, waitMs: delay, waitedMs: waited },
        'Wikimedia overloaded, waiting',
      );
      await sleep(delay);
      waited += delay;
      continue;
    }
    throw new Error(`Wikimedia answered ${res.status}${body?.error ? ` (${body.error.code})` : ''} for ${url.origin}${url.pathname}`);
  }
}

async function select<V extends string>(query: string, options: Options): Promise<Record<V, { value: string }>[]> {
  const url = new URL(SPARQL);
  url.searchParams.set('query', query);
  url.searchParams.set('format', 'json');
  const body = (await getJson(url, options)) as { results: { bindings: Record<V, { value: string }>[] } };
  return body.results.bindings;
}

const itemId = (uri: string) => uri.split('/').at(-1)!;

/** Every game item that has a BGG id, with that id; an item with several BGG ids comes once per id. */
export async function listBoardGames(options: Options = {}): Promise<{ item: string; bggId: string }[]> {
  return (await select<'item' | 'bgg'>(GAMES_QUERY, options)).map((b) => ({ item: itemId(b.item.value), bggId: b.bgg.value }));
}

/** Every game item without a BGG id, traditional games and variants included: see `isPublishedGame`. */
export async function listGamesWithoutBgg(options: Options = {}): Promise<string[]> {
  return (await select<'item'>(GAMES_WITHOUT_BGG_QUERY, options)).map((b) => itemId(b.item.value));
}

/** Every expansion of a board game, with its BGG id when it has one; an item with several BGG ids comes once per id. */
export async function listExpansions(options: Options = {}): Promise<{ item: string; bggId: string | null }[]> {
  return (await select<'item' | 'bgg'>(EXPANSIONS_QUERY, options)).map((b) => ({ item: itemId(b.item.value), bggId: b.bgg?.value ?? null }));
}

/** Labels, aliases, claims and sitelinks of these entities, 50 per call with a pause between calls. Missing entities are left out. */
export async function fetchEntities(ids: string[], options: Options = {}): Promise<Map<string, WikidataEntity>> {
  const { sleep = wait } = options;
  const entities = new Map<string, WikidataEntity>();
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(DELAY_MS);
    const url = new URL(API);
    url.search = new URLSearchParams({
      action: 'wbgetentities',
      ids: ids.slice(i, i + BATCH_SIZE).join('|'),
      props: 'labels|aliases|claims|sitelinks',
      format: 'json',
      maxlag: '5',
    }).toString();
    const body = (await getJson(url, options)) as { entities: Record<string, WikidataEntity & { missing?: string }> };
    for (const entity of Object.values(body.entities)) if (!('missing' in entity)) entities.set(entity.id, entity);
  }
  return entities;
}
