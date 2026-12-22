import { eq, inArray, like, or } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { applyPublisherNames, type PublisherRename } from '../../scripts/lib/publisher-names';
import { foldPublishers } from '../../scripts/lib/publishers';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { getPublisher, publisherNamedAs } from '../../src/lib/credits';
import { gameIdentifiers, gamePublishers, games, publisherNames, publishers, sourceRecords } from '../../src/lib/db/schema';
import type { NamedRef, SourceGame } from '../../src/lib/sources';

// External ids 996,000,000 to 996,999,999, Wikidata items Q996… and "Rename Test" names: nothing touches real data.
const id = (n: number) => String(996_000_000 + n);
const ITEM = 'Q996000001';
const OTHER_ITEM = 'Q996000002';

const RENAME: PublisherRename = {
  slug: 'rename-test-guild',
  name: 'Rename Test Guild',
  formerly: ['Rename Test Circle'],
  wikidata: ITEM,
  source: 'https://example.org/renamed',
};

const record = (n: number, list: NamedRef[], source: SourceGame['source'] = 'wikipedia-fr'): SourceGame => ({
  source,
  externalId: id(n),
  name: `Rename Test Game ${n}`,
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

describe.skipIf(!process.env.DATABASE_URL)('applyPublisherNames (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, '996______'));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, '996______'));
    await db.delete(publishers).where(or(like(publishers.wikidataId, 'Q996%'), like(publishers.slug, 'rename-test-%')));
    await db.delete(publisherNames).where(like(publisherNames.slug, 'rename-test-%'));
  });
  afterAll(() => close());

  const save = async (n: number, list: NamedRef[], source?: SourceGame['source']) => (await saveSourceGame(db, record(n, list, source)))!;
  const publishersOf = async (gameId: number) =>
    (
      await db
        .select({ name: publishers.name })
        .from(gamePublishers)
        .innerJoin(publishers, eq(publishers.id, gamePublishers.publisherId))
        .where(eq(gamePublishers.gameId, gameId))
    ).map((p) => p.name);
  const bySlug = async (slug: string) => (await db.select().from(publishers).where(eq(publishers.slug, slug)))[0];

  it('should give one page to a renamed publisher, with the games of both names, and redirect the former one', async () => {
    const old = await save(1, [{ name: 'Rename Test Circle' }]);
    await save(2, [{ name: 'Rename Test Guild' }]);
    await save(3, [{ name: 'Rename Test Guild' }, { name: 'Rename Test Circle' }]);

    expect(await applyPublisherNames(db, [RENAME])).toEqual({ changed: 1, folded: 1, missing: 0 });

    expect(await publishersOf(old)).toEqual(['Rename Test Guild']);
    expect(await getPublisher(db, 'rename-test-guild')).toMatchObject({ total: 3, formerNames: ['Rename Test Circle'], wikidataId: ITEM });
    expect(await getPublisher(db, 'rename-test-circle')).toBeUndefined();
    expect(await publisherNamedAs(db, 'rename-test-circle')).toBe('rename-test-guild');
  });

  it('should change nothing when applied again, not even the date of the games', async () => {
    const gameId = await save(1, [{ name: 'Rename Test Circle' }]);
    await save(2, [{ name: 'Rename Test Guild' }]);
    await applyPublisherNames(db, [RENAME]);
    const dateOf = async () => (await db.select({ at: games.changedAt }).from(games).where(eq(games.id, gameId)))[0]!.at;
    const before = await dateOf();

    expect(await applyPublisherNames(db, [RENAME])).toEqual({ changed: 0, folded: 0, missing: 0 });
    expect(await dateOf()).toEqual(before);
  });

  it('should keep the address of the only page of a publisher and change its name', async () => {
    await save(1, [{ name: 'Rename Test Circle' }]);

    await applyPublisherNames(db, [{ ...RENAME, slug: 'rename-test-circle' }]);

    expect((await getPublisher(db, 'rename-test-circle'))?.name).toBe('Rename Test Guild');
    expect(await publisherNamedAs(db, 'rename-test-guild')).toBe('rename-test-circle');
  });

  it('should find the publisher when a source still uses its former name, with or without an id', async () => {
    await save(1, [{ name: 'Rename Test Guild' }]);
    await applyPublisherNames(db, [RENAME]);

    const bare = await save(2, [{ name: 'Rename Test Circle' }]);
    const withId = await save(3, [{ name: 'Rename Test Circle', bggId: 996_000_001 }], 'bgg');

    expect(await publishersOf(bare)).toEqual(['Rename Test Guild']);
    expect(await publishersOf(withId)).toEqual(['Rename Test Guild']);
  });

  it('should hold its name against the sources that know its ids, and never fold its page', async () => {
    await save(1, [{ name: 'Rename Test Guild', bggId: 996_000_001 }], 'bgg');
    await applyPublisherNames(db, [RENAME]);

    const fromBgg = await save(2, [{ name: 'Rename Test Guild Ltd', bggId: 996_000_001 }], 'bgg');
    const fromWikidata = await save(3, [{ name: 'Rename Test Guild Games', wikidata: ITEM }], 'wikidata');
    await foldPublishers(db);

    expect(await publishersOf(fromBgg)).toEqual(['Rename Test Guild']);
    expect(await publishersOf(fromWikidata)).toEqual(['Rename Test Guild']);
    expect((await bySlug('rename-test-guild'))?.name).toBe('Rename Test Guild');
  });

  it('should not fold a listed publisher without a Wikidata item into one with the same significant words', async () => {
    const gameId = await save(1, [{ name: 'Rename Test Guild' }]);
    await applyPublisherNames(db, [{ ...RENAME, wikidata: undefined }]);
    await save(2, [{ name: 'Rename Test Guild Games', wikidata: OTHER_ITEM }], 'wikidata');

    await foldPublishers(db);

    expect(await publishersOf(gameId)).toEqual(['Rename Test Guild']);
  });

  it('should keep the redirects and the subsidiaries of a folded page, and its BGG id', async () => {
    await save(1, [{ name: 'Rename Test Guild' }]);
    await save(2, [{ name: 'Rename Test Circle', bggId: 996_000_002 }], 'bgg');
    const former = (await bySlug('rename-test-circle'))!;
    await db.insert(publisherNames).values({ slug: 'rename-test-oldest', publisherId: former.id });
    await db.insert(publishers).values({ slug: 'rename-test-brand', name: 'Rename Test Brand', wikidataId: OTHER_ITEM, parentId: former.id });

    await applyPublisherNames(db, [RENAME]);

    const kept = (await bySlug('rename-test-guild'))!;
    expect(await publisherNamedAs(db, 'rename-test-oldest')).toBe('rename-test-guild');
    expect((await bySlug('rename-test-brand'))?.parentId).toBe(kept.id);
    expect(kept.bggId).toBe(996_000_002);
  });

  it('should fold the page already tied to the same Wikidata item, whatever its name', async () => {
    await save(1, [{ name: 'Rename Test Guild' }]);
    await save(2, [{ name: 'Rename Test Society', wikidata: ITEM }], 'wikidata');

    await applyPublisherNames(db, [RENAME]);

    expect(await publisherNamedAs(db, 'rename-test-society')).toBe('rename-test-guild');
    expect((await bySlug('rename-test-guild'))?.wikidataId).toBe(ITEM);
  });

  it('should refuse to fold another publisher, and then change nothing', async () => {
    await save(1, [{ name: 'Rename Test Guild' }]);
    const other = await save(2, [{ name: 'Rename Test Circle', wikidata: OTHER_ITEM }], 'wikidata');

    await expect(applyPublisherNames(db, [RENAME])).rejects.toThrow(OTHER_ITEM);

    expect(await publishersOf(other)).toEqual(['Rename Test Circle']);
    expect((await bySlug('rename-test-guild'))?.formerNames).toBeNull();
  });

  it('should refuse a former name that already leads to another publisher', async () => {
    await save(1, [{ name: 'Rename Test Guild' }]);
    await save(2, [{ name: 'Rename Test Other', wikidata: OTHER_ITEM, writtenAs: 'Rename Test Circle' }], 'wikidata');

    await expect(applyPublisherNames(db, [RENAME])).rejects.toThrow('rename-test-circle');
  });

  it('should skip a publisher the site does not have', async () => {
    expect(await applyPublisherNames(db, [RENAME])).toEqual({ changed: 0, folded: 0, missing: 1 });
  });

  it('should date the games of the renamed publisher as changed', async () => {
    const gameId = await save(1, [{ name: 'Rename Test Circle' }]);
    const keptGameId = await save(2, [{ name: 'Rename Test Guild' }]);
    const old = new Date('2000-01-01');
    // As if both games were loaded long before.
    await db
      .update(games)
      .set({ changedAt: old })
      .where(inArray(games.id, db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, '996______'))));

    await applyPublisherNames(db, [RENAME]);

    const changedAt = async (gameId: number) => (await db.select({ at: games.changedAt }).from(games).where(eq(games.id, gameId)))[0]!.at!;
    expect((await changedAt(gameId)).getTime()).toBeGreaterThan(old.getTime());
    expect((await changedAt(keptGameId)).getTime()).toBeGreaterThan(old.getTime());
  });
});
