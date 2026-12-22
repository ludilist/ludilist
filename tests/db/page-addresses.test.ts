import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { listPageAddresses } from '../../scripts/lib/page-addresses';
import { locales, paths } from '../../src/i18n/locales';
import { listCreditSlugs } from '../../src/lib/credits';
import { gamePeople, gamePublishers, games, gameTranslations, people, publishers } from '../../src/lib/db/schema';
import { listGameSlugs, PAGE_SIZE } from '../../src/lib/games';
import { SITEMAP_CHUNK } from '../../src/lib/sitemap';
import { countingDb } from './count-queries';

// Every row here carries the made-up word "Qpa", so nothing collides with real data.
describe.skipIf(!process.env.DATABASE_URL)('page addresses (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];
  let counter: ReturnType<typeof countingDb>;
  let addresses: string[];
  const ids = { games: [] as number[], people: [] as number[], publishers: [] as number[] };

  beforeAll(async () => {
    let pool: Conn['pool'];
    ({ db, pool, close } = openDb());
    counter = countingDb(pool);
    const gameRows = await db
      .insert(games)
      .values([
        { name: 'Qpa Thin', yearPublished: 2010 },
        ...Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({ name: `Qpa Many ${i}`, yearPublished: 2000 + (i % 20), minPlayers: 2 })),
      ])
      .returning({ id: games.id });
    ids.games = gameRows.map((g) => g.id);
    const [thin, ...many] = ids.games as [number, ...number[]];
    await db
      .insert(gameTranslations)
      .values(ids.games.flatMap((gameId, i) => locales.map((locale) => ({ gameId, locale, slug: `qpa-${locale}-${i}` }))));

    const personRows = await db
      .insert(people)
      .values([
        { slug: 'qpa-single', name: 'Qpa Single' },
        { slug: 'qpa-prolific', name: 'Qpa Prolific' },
        { slug: 'qpa-artist', name: 'Qpa Artist' },
        { slug: '', name: 'Qpa Nameless' },
      ])
      .returning({ id: people.id });
    ids.people = personRows.map((p) => p.id);
    const [single, prolific, artist, nameless] = ids.people as [number, number, number, number];
    await db.insert(gamePeople).values([
      { gameId: thin, personId: single, role: 'designer' },
      { gameId: thin, personId: artist, role: 'artist' },
      { gameId: thin, personId: nameless, role: 'designer' },
      ...many.map((gameId) => ({ gameId, personId: prolific, role: 'designer' as const })),
    ]);

    const publisherRows = await db
      .insert(publishers)
      .values([
        { slug: 'qpa-small', name: 'Qpa Small' },
        { slug: 'qpa-empty', name: 'Qpa Empty' },
        { slug: '', name: 'Qpa Nameless' },
      ])
      .returning({ id: publishers.id });
    ids.publishers = publisherRows.map((p) => p.id);
    await db.insert(gamePublishers).values([
      { gameId: thin, publisherId: ids.publishers[0]! },
      { gameId: thin, publisherId: ids.publishers[2]! },
    ]);

    addresses = await listPageAddresses(db);
  });

  afterAll(async () => {
    await db.delete(games).where(inArray(games.id, ids.games));
    await db.delete(people).where(inArray(people.id, ids.people));
    await db.delete(publishers).where(inArray(publishers.id, ids.publishers));
    await close();
  });

  test('every sitemap address is listed', async () => {
    const expected = ['/robots.txt', '/sitemap.xml', '/sitemaps/pages.xml', '/sitemaps/games-1.xml'];
    for (const l of locales) expected.push(paths.home(l), paths.games(l), paths.sources(l));
    for (let n = 1; ; n++) {
      const rows = await listGameSlugs(db, SITEMAP_CHUNK, (n - 1) * SITEMAP_CHUNK);
      if (rows.length === 0) break;
      expected.push(`/sitemaps/games-${n}.xml`, ...rows.flatMap((g) => locales.map((l) => paths.game(l, g.slugs[l]))));
    }
    for (let n = 1; ; n++) {
      const rows = await listCreditSlugs(db, SITEMAP_CHUNK, (n - 1) * SITEMAP_CHUNK);
      if (rows.length === 0) break;
      expected.push(
        `/sitemaps/credits-${n}.xml`,
        ...rows.flatMap(({ kind, slug }) => locales.map((l) => (kind === 'designer' ? paths.designer(l, slug) : paths.publisher(l, slug)))),
      );
    }
    const listed = new Set(addresses);
    expect(expected.filter((path) => !listed.has(path))).toEqual([]);
  });

  test('noindex games and credits are listed', () => {
    for (const l of locales) {
      expect(addresses).toContain(paths.game(l, `qpa-${l}-0`));
      expect(addresses).toContain(paths.designer(l, 'qpa-single'));
      expect(addresses).toContain(paths.publisher(l, 'qpa-small'));
      expect(addresses).toContain(paths.legal(l));
    }
  });

  test('a person who designed nothing and a publisher without games have no page', () => {
    for (const l of locales) {
      expect(addresses).not.toContain(paths.designer(l, 'qpa-artist'));
      expect(addresses).not.toContain(paths.publisher(l, 'qpa-empty'));
    }
  });

  test('a designer or publisher with an empty slug has no page', () => {
    expect(addresses.filter((path) => path.endsWith('/'))).toEqual([]);
  });

  test("a list's last page is listed and the next one is not", () => {
    for (const l of locales) {
      expect(addresses).toContain(paths.designer(l, 'qpa-prolific'));
      expect(addresses).toContain(paths.designer(l, 'qpa-prolific', 2));
      expect(addresses).not.toContain(paths.designer(l, 'qpa-prolific', 3));
      // The games list holds at least this fixture's PAGE_SIZE + 2 games, so it has a second page.
      expect(addresses).toContain(paths.games(l, 2));
    }
  });

  test('no address repeats', () => {
    expect(addresses.length).toBe(new Set(addresses).size);
  });

  test('reads the database in a few queries, whatever the number of pages', async () => {
    expect(await counter.queriesOf((counted) => listPageAddresses(counted))).toBeLessThanOrEqual(6);
  });
});
