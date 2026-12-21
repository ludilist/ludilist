import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { changedTags, takeSnapshot } from '../../scripts/lib/changed-pages';
import { openDb } from '../../scripts/lib/db';
import { joinGames } from '../../scripts/lib/join';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { gameIdentifiers, gamePeople, gamePublishers, games, people, publishers, sourceRecords } from '../../src/lib/db/schema';
import type { SourceGame } from '../../src/lib/sources';

// External ids from 997,000,000 to 997,999,999, and "Changed Test" names.
const id = (n: number) => String(997_000_000 + n);

const record = (n: number, overrides: Partial<SourceGame> = {}): SourceGame => ({
  source: 'wikidata',
  externalId: id(n),
  name: `Changed Test ${n}`,
  titles: {},
  yearPublished: 2020,
  minPlayers: 2,
  maxPlayers: 4,
  minPlaytime: 30,
  maxPlaytime: 45,
  minAge: 10,
  imageUrl: null,
  thumbnailUrl: null,
  imageCredit: null,
  designers: [],
  artists: [],
  publishers: [],
  mechanics: [],
  categories: [],
  awards: [],
  rating: null,
  notability: null,
  crossIds: {},
  ...overrides,
});

describe.skipIf(!process.env.DATABASE_URL)('changedTags (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];
  // Later than any other game of the database, so that only the test's own changes count.
  const before = { at: '2090-01-01T00:00:00.000Z', gameIds: [], publishers: {} };
  const after = new Date('2090-01-02');

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, '997______'));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, '997______'));
    await db.delete(people).where(like(people.slug, 'changed-test-%'));
    await db.delete(publishers).where(like(publishers.slug, 'changed-test-%'));
  });
  afterAll(() => close());

  const save = async (n: number, overrides: Partial<SourceGame> = {}) => (await saveSourceGame(db, record(n, overrides)))!;
  const markChanged = (gameId: number) => db.update(games).set({ changedAt: after }).where(eq(games.id, gameId));

  it('should list nothing when no game changed', async () => {
    await save(1);

    expect(await changedTags(db, before)).toEqual([]);
  });

  it('should list a changed game with its designers, artists and publishers, the lists and the sitemaps', async () => {
    const gameId = await save(1, {
      designers: [{ name: 'Changed Test Designer' }],
      artists: [{ name: 'Changed Test Artist' }],
      publishers: [{ name: 'Changed Test Publisher' }],
    });
    await save(2, { designers: [{ name: 'Changed Test Other' }] });
    await markChanged(gameId);
    const persons = await db.select({ id: gamePeople.personId }).from(gamePeople).where(eq(gamePeople.gameId, gameId));
    const [publisher] = await db.select({ id: gamePublishers.publisherId }).from(gamePublishers).where(eq(gamePublishers.gameId, gameId));

    const tags = await changedTags(db, before);

    expect(persons).toHaveLength(2);
    expect(tags.toSorted()).toEqual(['games', 'sitemaps', `game:${gameId}`, `publisher:${publisher!.id}`, ...persons.map((p) => `person:${p.id}`)].toSorted());
  });

  it('should list the base game and the series of a changed game, whose pages show it', async () => {
    const base = await save(1);
    const series = await save(2);
    const expansion = await save(3, { expansionOf: undefined });
    await db.update(games).set({ baseGameId: base, seriesId: series }).where(eq(games.id, expansion));
    await markChanged(expansion);

    expect(await changedTags(db, before)).toEqual(expect.arrayContaining([`game:${expansion}`, `game:${base}`, `game:${series}`]));
  });

  it('should list a deleted game, whose page must stop answering', async () => {
    const gameId = await save(1);
    await db.delete(games).where(eq(games.id, gameId));

    expect((await changedTags(db, { ...before, gameIds: [gameId] })).toSorted()).toEqual([`game:${gameId}`, 'games', 'sitemaps'].toSorted());
  });

  it('should list both pages of two games joined since the snapshot', async () => {
    const kept = await save(1);
    const joined = await save(2, { source: 'bgg' });
    await db
      .update(games)
      .set({ changedAt: new Date('2020-01-01') })
      .where(inArray(games.id, [kept, joined]));
    const snapshot = await takeSnapshot(db);

    await joinGames(db, [{ keep: ['wikidata', id(1)], join: [['bgg', id(2)]] }]);

    expect(await changedTags(db, snapshot)).toEqual(expect.arrayContaining([`game:${kept}`, `game:${joined}`]));
  });

  it("should list only the page of a publisher whose Wikidata facts changed, which no game's change date shows", async () => {
    const gameId = await save(1, { publishers: [{ name: 'Changed Test Publisher' }, { name: 'Changed Test Unchanged' }] });
    await db.update(games).set({ changedAt: new Date('2020-01-01') }).where(eq(games.id, gameId));
    const [changed, unchanged] = await db
      .select({ id: publishers.id })
      .from(publishers)
      .where(inArray(publishers.slug, ['changed-test-publisher', 'changed-test-unchanged']))
      .orderBy(publishers.slug);
    const snapshot = await takeSnapshot(db);

    await db.update(publishers).set({ country: 'FR' }).where(eq(publishers.id, changed!.id));
    await db.update(publishers).set({ country: null }).where(eq(publishers.id, unchanged!.id));

    expect(await changedTags(db, snapshot)).toEqual([`publisher:${changed!.id}`]);
  });
});
