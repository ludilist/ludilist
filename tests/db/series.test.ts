import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import type { GameRef } from '../../scripts/lib/join';
import { tieSeries } from '../../scripts/lib/series';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { gameIdentifiers, games, sourceRecords } from '../../src/lib/db/schema';
import type { SourceGame } from '../../src/lib/sources';

// External ids from 995,000,000 to 995,999,999, and "Series Test" names. A test leaves no series behind, as each run of
// `tieSeries` unties every game its list leaves out.
const id = (n: number) => String(995_000_000 + n);
const source = 'catalogue-series-test' as const;
const ref = (n: number): GameRef => [source, id(n)];

const record = (n: number, overrides: Partial<SourceGame> = {}): SourceGame => ({
  source,
  externalId: id(n),
  name: `Series Test ${n}`,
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
const none = { tied: 0, untied: 0, unchanged: 0, waiting: 0, refused: 0 };

describe.skipIf(!process.env.DATABASE_URL)('tieSeries (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, '995______'));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, '995______'));
  });
  afterAll(() => close());

  const gameOf = async (n: number) => {
    const [row] = await db
      .select({ game: games })
      .from(games)
      .innerJoin(gameIdentifiers, eq(gameIdentifiers.gameId, games.id))
      .where(and(eq(gameIdentifiers.source, source), eq(gameIdentifiers.externalId, id(n))));
    return row!.game;
  };
  const longAgo = () =>
    db
      .update(games)
      .set({ changedAt: new Date('2020-01-01') })
      .where(like(games.name, 'Series Test%'));
  const years = async (ns: number[]) => Promise.all(ns.map(async (n) => (await gameOf(n)).changedAt.getFullYear()));

  it('should tie each box to its series, and change nothing the second time', async () => {
    for (const n of [1, 2, 3]) await saveSourceGame(db, record(n));
    await longAgo();
    const series = [{ game: ref(1), boxes: [ref(2), ref(3)] }];

    expect(await tieSeries(db, series)).toEqual({ ...none, tied: 2 });
    const seriesId = (await gameOf(1)).id;
    expect([(await gameOf(2)).seriesId, (await gameOf(3)).seriesId, (await gameOf(1)).seriesId]).toEqual([seriesId, seriesId, null]);
    expect(Math.min(...(await years([1, 2, 3])))).toBeGreaterThan(2020);

    await longAgo();
    expect(await tieSeries(db, series)).toEqual({ ...none, unchanged: 2 });
    expect(await years([1, 2, 3])).toEqual([2020, 2020, 2020]);
  });

  it('should untie a box no longer listed, and move the dates of both pages', async () => {
    for (const n of [1, 2, 3]) await saveSourceGame(db, record(n));
    await tieSeries(db, [{ game: ref(1), boxes: [ref(2), ref(3)] }]);
    await longAgo();

    expect(await tieSeries(db, [{ game: ref(1), boxes: [ref(2)] }])).toEqual({ ...none, unchanged: 1, untied: 1 });
    expect((await gameOf(3)).seriesId).toBeNull();
    const [seriesYear, keptYear, untiedYear] = await years([1, 2, 3]);
    expect(seriesYear).toBeGreaterThan(2020);
    expect(keptYear).toBe(2020);
    expect(untiedYear).toBeGreaterThan(2020);
  });

  it('should keep the series of a box that an import changes', async () => {
    for (const n of [1, 2]) await saveSourceGame(db, record(n));
    await tieSeries(db, [{ game: ref(1), boxes: [ref(2)] }]);

    await saveSourceGame(db, record(2, { minAge: 12 }));

    expect(await gameOf(2)).toMatchObject({ minAge: 12, seriesId: (await gameOf(1)).id });
  });

  it('should wait for a box or a series the site does not have yet', async () => {
    for (const n of [1, 2]) await saveSourceGame(db, record(n));

    expect(await tieSeries(db, [{ game: ref(1), boxes: [ref(2), ref(8)] }])).toEqual({ ...none, tied: 1, waiting: 1 });
    expect(await tieSeries(db, [{ game: ref(9), boxes: [ref(2)] }])).toEqual({ ...none, waiting: 1, untied: 1 });
  });

  it('should refuse a series that is an expansion or a box of another series, and a box that is its own series', async () => {
    for (const n of [1, 2, 3]) await saveSourceGame(db, record(n));
    await saveSourceGame(db, record(4, { expansionOf: id(1) }));

    expect(await tieSeries(db, [{ game: ref(4), boxes: [ref(2)] }])).toEqual({ ...none, refused: 1 });
    expect(await tieSeries(db, [{ game: ref(1), boxes: [ref(1)] }])).toEqual({ ...none, refused: 1 });
    expect(
      await tieSeries(db, [
        { game: ref(1), boxes: [ref(2)] },
        { game: ref(2), boxes: [ref(3)] },
      ]),
    ).toEqual({ ...none, tied: 1, refused: 1 });
  });
});
