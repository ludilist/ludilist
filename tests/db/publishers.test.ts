import { eq, inArray, like, or } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { foldPublishers } from '../../scripts/lib/publishers';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { getPublisher, publisherNamedAs } from '../../src/lib/credits';
import { gameIdentifiers, gamePublishers, games, publishers, sourceRecords } from '../../src/lib/db/schema';
import type { NamedRef, SourceGame } from '../../src/lib/sources';

// Real, migrated database, skipped without DATABASE_URL. Ids 991,000,000 to 991,999,999, Wikidata items Q991…
// and "Publisher Test" names: nothing touches real data.
const FIRST_TEST_ID = 991_000_000;
const TEST_IDS = '991______';
const id = (n: number) => String(FIRST_TEST_ID + n);
const ITEM = 'Q991000001';
const OTHER_ITEM = 'Q991000002';

const record = (source: SourceGame['source'], n: number, list: NamedRef[]): SourceGame => ({
  source,
  externalId: id(n),
  name: `Publisher Test Game ${n}`,
  titles: {},
  yearPublished: 2020,
  minPlayers: 2,
  maxPlayers: 4,
  minPlaytime: null,
  maxPlaytime: null,
  minAge: null,
  imageUrl: null,
  thumbnailUrl: null,
  imageCredit: null,
  designers: [],
  artists: [],
  publishers: list,
  mechanics: [],
  categories: [],
  awards: [],
  rating: null,
  notability: null,
  crossIds: {},
});

describe.skipIf(!process.env.DATABASE_URL)('publishers (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, TEST_IDS));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, TEST_IDS));
    await db.delete(publishers).where(or(like(publishers.wikidataId, 'Q991%'), like(publishers.slug, 'publisher-test-%')));
  });
  afterAll(() => close());

  const publishersOf = async (gameId: number | null) =>
    (
      await db
        .select({ name: publishers.name, slug: publishers.slug })
        .from(gamePublishers)
        .innerJoin(publishers, eq(publishers.id, gamePublishers.publisherId))
        .where(eq(gamePublishers.gameId, gameId!))
    ).map((p) => p.name);

  it('should give one publisher to every name a source ties to the same Wikidata item', async () => {
    const a = await saveSourceGame(db, record('wikidata', 1, [{ name: 'Publisher Test Kosmos', wikidata: ITEM }]));
    const b = await saveSourceGame(
      db,
      record('wikipedia-de', 2, [{ name: 'Publisher Test Kosmos', wikidata: ITEM, writtenAs: 'Publisher Test Kosmos Verlag' }]),
    );

    expect(await publishersOf(a)).toEqual(['Publisher Test Kosmos']);
    expect(await publishersOf(b)).toEqual(['Publisher Test Kosmos']);
    expect(await db.select().from(publishers).where(eq(publishers.wikidataId, ITEM))).toHaveLength(1);
  });

  it('should find a Wikidata publisher by another name it was given, when a source names it without an id', async () => {
    await saveSourceGame(db, record('wikipedia-de', 1, [{ name: 'Publisher Test Kosmos', wikidata: ITEM, writtenAs: 'Publisher Test Kosmos Spiele' }]));

    const game = await saveSourceGame(db, record('wikipedia-fr', 2, [{ name: 'Publisher Test Kosmos Spiele' }]));

    expect(await publishersOf(game)).toEqual(['Publisher Test Kosmos']);
  });

  it('should fold an earlier duplicate into its Wikidata publisher and redirect its page there', async () => {
    const early = await saveSourceGame(db, record('wikipedia-fr', 1, [{ name: 'Publisher Test Kosmos Spiele' }]));
    await saveSourceGame(db, record('wikipedia-de', 2, [{ name: 'Publisher Test Kosmos', wikidata: ITEM, writtenAs: 'Publisher Test Kosmos Spiele' }]));

    await foldPublishers(db);

    expect(await publishersOf(early)).toEqual(['Publisher Test Kosmos']);
    expect(await getPublisher(db, 'publisher-test-kosmos-spiele')).toBeUndefined();
    expect(await publisherNamedAs(db, 'publisher-test-kosmos-spiele')).toBe('publisher-test-kosmos');
  });

  it('should fold a name with exactly the significant words of one Wikidata publisher', async () => {
    const early = await saveSourceGame(db, record('wikipedia-fr', 1, [{ name: 'Publisher Test Zoch' }]));
    await saveSourceGame(db, record('wikidata', 2, [{ name: 'Publisher Test Zoch Verlag', wikidata: ITEM }]));

    await foldPublishers(db);

    expect(await publishersOf(early)).toEqual(['Publisher Test Zoch Verlag']);
  });

  it('should not fold a name that only shares some words with a Wikidata publisher', async () => {
    const brand = await saveSourceGame(db, record('wikipedia-fr', 1, [{ name: 'Publisher Test Blatz' }]));
    await saveSourceGame(db, record('wikidata', 2, [{ name: 'Publisher Test Schmidt', wikidata: ITEM }]));

    await foldPublishers(db);

    expect(await publishersOf(brand)).toEqual(['Publisher Test Blatz']);
  });

  it('should leave a name given to two different items to neither', async () => {
    await saveSourceGame(db, record('wikipedia-de', 1, [{ name: 'Publisher Test Parker Brothers', wikidata: ITEM, writtenAs: 'Publisher Test Parker' }]));
    await saveSourceGame(db, record('wikipedia-en', 2, [{ name: 'Publisher Test Hasbro', wikidata: OTHER_ITEM, writtenAs: 'Publisher Test Parker' }]));

    const game = await saveSourceGame(db, record('wikipedia-fr', 3, [{ name: 'Publisher Test Parker' }]));

    expect(await publishersOf(game)).toEqual(['Publisher Test Parker']);
    expect(await publisherNamedAs(db, 'publisher-test-parker')).toBeUndefined();
  });

  it('should keep the name of a Wikidata publisher when a source names it differently without an id', async () => {
    const game = await saveSourceGame(db, record('wikidata', 1, [{ name: 'Publisher Test Kosmos', wikidata: ITEM }]));
    await saveSourceGame(db, record('wikipedia-fr', 2, [{ name: 'Publisher Test Kosmos' }]));

    expect(await publishersOf(game)).toEqual(['Publisher Test Kosmos']);
  });

  it('should keep apart a publisher of the same name with another Wikidata item', async () => {
    await saveSourceGame(db, record('wikidata', 1, [{ name: 'Publisher Test Pegasus', wikidata: ITEM }]));
    await saveSourceGame(db, record('wikidata', 2, [{ name: 'Publisher Test Pegasus', wikidata: OTHER_ITEM }]));

    const rows = await db.select({ slug: publishers.slug }).from(publishers).where(like(publishers.wikidataId, 'Q991%'));
    expect(rows.map((r) => r.slug).sort()).toEqual(['publisher-test-pegasus', `publisher-test-pegasus-${OTHER_ITEM.toLowerCase()}`]);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('publisher facts (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, TEST_IDS));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, TEST_IDS));
    await db.delete(publishers).where(or(like(publishers.wikidataId, 'Q991%'), like(publishers.slug, 'publisher-test-%')));
  });
  afterAll(() => close());

  it('should show what Wikidata says of a publisher, linking its group only when the group has a page', async () => {
    await saveSourceGame(db, record('wikidata', 1, [{ name: 'Publisher Test Days', wikidata: ITEM }]));
    const [group] = await db.insert(publishers).values({ slug: 'publisher-test-group', name: 'Publisher Test Group', wikidataId: OTHER_ITEM }).returning();
    await db
      .update(publishers)
      .set({ country: 'US', founded: 2002, website: 'https://example.org/', parentId: group!.id, wikipedia: { en: 'Days of Wonder' } })
      .where(eq(publishers.wikidataId, ITEM));

    expect(await getPublisher(db, 'publisher-test-days')).toMatchObject({
      wikidataId: ITEM,
      country: 'US',
      founded: 2002,
      website: 'https://example.org/',
      wikipedia: { en: 'Days of Wonder' },
      parent: null,
    });

    await saveSourceGame(db, record('wikidata', 2, [{ name: 'Publisher Test Group', wikidata: OTHER_ITEM }]));
    expect((await getPublisher(db, 'publisher-test-days'))?.parent).toEqual({ slug: 'publisher-test-group', name: 'Publisher Test Group' });
  });
});
