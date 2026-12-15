import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { listGaps } from '../../scripts/lib/gaps';
import { gameIdentifiers, games } from '../../src/lib/db/schema';

// BGG ids from 993,000,000 to 993,999,999. Huge notabilities put these games ahead of real ones.
const FIRST_TEST_ID = 993_000_000;

describe.skipIf(!process.env.DATABASE_URL)('listGaps (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];
  let ids: number[];

  beforeAll(async () => {
    // Opened here rather than at file load: without DATABASE_URL, openDb() would throw before skipIf applies.
    ({ db, close } = openDb());
    const complete = { yearPublished: 2000, minPlayers: 2, maxPlayers: 4, minPlaytime: 30, maxPlaytime: 30, minAge: 8 };
    const rows = await db
      .insert(games)
      .values([
        { name: 'Gaps Test Famous', ...complete, yearPublished: null, minAge: null, notability: 1_000_002 },
        { name: 'Gaps Test Known', ...complete, minPlaytime: null, maxPlaytime: null, notability: 1_000_001 },
        { name: 'Gaps Test Complete', ...complete, notability: 1_000_003 },
      ])
      .returning({ id: games.id });
    ids = rows.map((r) => r.id);
    await db.insert(gameIdentifiers).values([
      { gameId: ids[0]!, source: 'bgg', externalId: String(FIRST_TEST_ID + 1) },
      { gameId: ids[0]!, source: 'wikidata', externalId: 'Q993000001' },
      // Another page of this game was joined to it: the id to look up is the game's own.
      { gameId: ids[1]!, source: 'wikidata', externalId: 'Q993000000', joined: true },
      { gameId: ids[1]!, source: 'wikidata', externalId: 'Q993000002' },
    ]);
  });
  afterAll(async () => {
    await db.delete(games).where(inArray(games.id, ids));
    await close();
  });

  it('lists the best-known games that miss a fact, with what they miss and their ids to look them up', async () => {
    expect(await listGaps(db, 2)).toEqual([
      { name: 'Gaps Test Famous', notability: 1_000_002, bggId: String(FIRST_TEST_ID + 1), wikidataId: 'Q993000001', missing: ['year', 'age'] },
      { name: 'Gaps Test Known', notability: 1_000_001, bggId: null, wikidataId: 'Q993000002', missing: ['playtime'] },
    ]);
  });
});
