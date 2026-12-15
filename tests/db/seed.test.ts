import { eq, inArray, like, or } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { seedLudilist, type LudilistGame } from '../../scripts/lib/seed';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { gameIdentifiers, gameRatings, games, gameTranslations, people, publishers, sourceRecords, terms } from '../../src/lib/db/schema';
import type { SourceGame } from '../../src/lib/sources';

// BGG ids from 991,000,000 to 991,999,999 (and Wikidata items Q991000000 on), catalogue keys from ean:9910000000000 and "Seed Test" names, cleaned up after each test.
const FIRST_TEST_ID = 991_000_000;
const TEST_IDS = '991______';
const TEST_KEYS = '%ean:991%';

const ludilistGame = (bggId: number): LudilistGame => ({
  bggId,
  name: 'Seed Test Game',
  year: 2019,
  players: [1, 5],
  playtime: [20, 40],
  age: 8,
  designers: ['Seed Test Designer'],
  publishers: ['Seed Test Publisher'],
  checkedAgainst: ['https://example.com/seed-test-game'],
  summary: { fr: 'Résumé Ludilist.', en: 'Ludilist summary.' },
});
const noTerms = { mechanic: {}, category: {} };

describe.skipIf(!process.env.DATABASE_URL)('seedLudilist (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  // Opened here rather than at file load: without DATABASE_URL, openDb() would throw before skipIf applies.
  beforeAll(() => {
    ({ db, close } = openDb());
  });

  afterEach(async () => {
    const testGames = db
      .select({ id: gameIdentifiers.gameId })
      .from(gameIdentifiers)
      .where(or(like(gameIdentifiers.externalId, TEST_IDS), like(gameIdentifiers.externalId, `Q${TEST_IDS}`), like(gameIdentifiers.externalId, TEST_KEYS)));
    await db.delete(games).where(inArray(games.id, testGames));
    await db
      .delete(sourceRecords)
      .where(or(like(sourceRecords.externalId, TEST_IDS), like(sourceRecords.externalId, `Q${TEST_IDS}`), like(sourceRecords.externalId, TEST_KEYS)));
    await db.delete(people).where(like(people.slug, 'seed-test-%'));
    await db.delete(publishers).where(like(publishers.slug, 'seed-test-%'));
    await db.delete(terms).where(like(terms.slug, 'seed-test-%'));
  });
  afterAll(() => close());

  const gameOf = async (bggId: number) => {
    const [link] = await db
      .select()
      .from(gameIdentifiers)
      .where(eq(gameIdentifiers.externalId, String(bggId)))
      .limit(1);
    return (await db.select().from(games).where(eq(games.id, link!.gameId)))[0]!;
  };

  it('creates a missing game from the facts Ludilist checked, without any rating', async () => {
    await seedLudilist(db, [ludilistGame(FIRST_TEST_ID + 1)], noTerms);

    const game = await gameOf(FIRST_TEST_ID + 1);
    expect(game).toMatchObject({ minAge: 8, maxPlayers: 5, provenance: { minAge: 'ludilist', players: 'ludilist' } });
    expect(await db.select().from(gameRatings).where(eq(gameRatings.gameId, game.id))).toEqual([]);
  });

  it('creates a game known only by its name and summary, with no facts', async () => {
    const { bggId, name, checkedAgainst, summary } = ludilistGame(FIRST_TEST_ID + 4);
    await seedLudilist(db, [{ bggId, name, checkedAgainst, summary }], noTerms);

    const game = await gameOf(FIRST_TEST_ID + 4);
    expect(game).toMatchObject({ name: 'Seed Test Game', yearPublished: null, minPlayers: null, minAge: null });
  });

  it('fills the facts a game misses without touching its summary when Ludilist wrote none', async () => {
    const bggId = FIRST_TEST_ID + 5;
    await seedLudilist(db, [ludilistGame(bggId)], noTerms);
    const { summary: _, ...factsOnly } = { ...ludilistGame(bggId), age: 10 };
    await seedLudilist(db, [factsOnly], noTerms);

    const game = await gameOf(bggId);
    expect(game.minAge).toBe(10);
    const rows = await db.select().from(gameTranslations).where(eq(gameTranslations.gameId, game.id));
    expect(rows.map((t) => t.summary).sort()).toEqual(['Ludilist summary.', 'Résumé Ludilist.']);
  });

  it('should move the date of the last change when a summary is new or rewritten, and only then', async () => {
    const bggId = FIRST_TEST_ID + 6;
    await seedLudilist(db, [ludilistGame(bggId)], noTerms);
    const { id } = await gameOf(bggId);
    const longAgo = () =>
      db
        .update(games)
        .set({ changedAt: new Date('2020-01-01') })
        .where(eq(games.id, id));

    await longAgo();
    await seedLudilist(db, [ludilistGame(bggId)], noTerms);
    expect((await gameOf(bggId)).changedAt.getFullYear()).toBe(2020);

    await seedLudilist(db, [{ ...ludilistGame(bggId), summary: { fr: 'Résumé réécrit.', en: 'Rewritten summary.' } }], noTerms);
    expect((await gameOf(bggId)).changedAt.getFullYear()).toBeGreaterThan(2020);
  });

  it('should write nothing for a game seeded again unchanged, only move its fetch date', async () => {
    const bggId = FIRST_TEST_ID + 7;
    await seedLudilist(db, [ludilistGame(bggId)], noTerms);
    const { id } = await gameOf(bggId);
    await db.update(games).set({ changedAt: new Date('2020-01-01') }).where(eq(games.id, id));

    const result = await seedLudilist(db, [ludilistGame(bggId)], noTerms);

    expect(result).toEqual({ saved: 0, unchanged: 1, notMerged: 0, waiting: 0 });
    expect((await gameOf(bggId)).changedAt.getFullYear()).toBe(2020);
  });

  it('should still rewrite the summary of a game whose facts are unchanged', async () => {
    const bggId = FIRST_TEST_ID + 8;
    await seedLudilist(db, [ludilistGame(bggId)], noTerms);

    const result = await seedLudilist(db, [{ ...ludilistGame(bggId), summary: { fr: 'Résumé réécrit.', en: 'Rewritten summary.' } }], noTerms);

    expect(result.unchanged).toBe(1);
    const { id, changedAt } = await gameOf(bggId);
    const rows = await db.select().from(gameTranslations).where(eq(gameTranslations.gameId, id));
    expect(rows.map((t) => t.summary).sort()).toEqual(['Rewritten summary.', 'Résumé réécrit.']);
    expect(Date.now() - changedAt.getTime()).toBeLessThan(60_000);
  });

  it('builds the French slug from the French title Ludilist gives', async () => {
    await seedLudilist(db, [{ ...ludilistGame(FIRST_TEST_ID + 3), frTitle: 'Seed Test Jeu' }], noTerms);

    const { id } = await gameOf(FIRST_TEST_ID + 3);
    const rows = await db.select().from(gameTranslations).where(eq(gameTranslations.gameId, id));
    expect(Object.fromEntries(rows.map((r) => [r.locale, r.slug]))).toEqual({ fr: 'seed-test-jeu', en: 'seed-test-game' });
  });

  it('puts its checked facts before those of a game imported from Wikidata, and adds its summary', async () => {
    const bggId = FIRST_TEST_ID + 2;
    await saveSourceGame(db, {
      source: 'wikidata',
      externalId: `Q${bggId}`,
      name: 'Seed Test Game',
      titles: {},
      yearPublished: 2019,
      minPlayers: 1,
      maxPlayers: 4,
      minPlaytime: 30,
      maxPlaytime: 45,
      minAge: 12,
      imageUrl: 'https://upload.wikimedia.org/real.jpg',
      thumbnailUrl: null,
      imageCredit: null,
      designers: [{ name: 'Seed Test Real Designer', bggId: null }],
      artists: [],
      publishers: [{ name: 'Seed Test Real Publisher', bggId: null }],
      mechanics: [],
      categories: [],
      awards: [],
      rating: { rank: 12, average: 7.9, bayesAverage: 7.7, usersRated: 50_000, weight: 1.8 },
      notability: null,
      crossIds: { bgg: String(bggId) },
    });

    await seedLudilist(db, [ludilistGame(bggId)], noTerms);

    const game = await gameOf(bggId);
    expect(game).toMatchObject({ name: 'Seed Test Game', minAge: 8, maxPlayers: 5, imageUrl: 'https://upload.wikimedia.org/real.jpg' });
    const [rating] = await db.select().from(gameRatings).where(eq(gameRatings.gameId, game.id));
    expect(rating).toMatchObject({ source: 'wikidata', rank: 12 });
    const summaries = await db.select().from(gameTranslations).where(eq(gameTranslations.gameId, game.id));
    expect(summaries.map((t) => t.summary).sort()).toEqual(['Ludilist summary.', 'Résumé Ludilist.']);
  });

  describe('games created from a catalogue', () => {
    const key = 'ean:9910000000001';
    const createdGame = async () => {
      const [link] = await db.select().from(gameIdentifiers).where(eq(gameIdentifiers.externalId, key));
      return link?.gameId;
    };
    // The record a publisher catalogue (a private connector) writes for a game the site did not have.
    const catalogueGame: SourceGame = {
      source: 'catalogue-seed-test',
      externalId: key,
      name: 'Seed Test Toutim',
      titles: {},
      yearPublished: null,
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
      publishers: [],
      mechanics: [],
      categories: [],
      awards: [],
      rating: null,
      notability: null,
      crossIds: {},
      eans: ['9910000000001'],
    };
    const summaryOnly = (k: string): LudilistGame => ({
      catalogue: { slug: 'seed-test', key: k },
      name: 'Seed Test Toutim',
      summary: { fr: 'Résumé.', en: 'Summary.' },
    });

    it('gives its summary to the game the catalogue created, found by its key', async () => {
      await saveSourceGame(db, catalogueGame);

      const result = await seedLudilist(db, [summaryOnly(key)], noTerms);

      expect(result).toEqual({ saved: 1, unchanged: 0, notMerged: 0, waiting: 0 });
      const summaries = await db
        .select({ locale: gameTranslations.locale, summary: gameTranslations.summary })
        .from(gameTranslations)
        .where(eq(gameTranslations.gameId, (await createdGame())!));
      expect(summaries).toEqual(
        expect.arrayContaining([
          { locale: 'fr', summary: 'Résumé.' },
          { locale: 'en', summary: 'Summary.' },
        ]),
      );
    });

    it('waits, creating nothing, while the catalogue has not created the game', async () => {
      const result = await seedLudilist(db, [summaryOnly('ean:9910000000002')], noTerms);

      expect(result).toEqual({ saved: 0, unchanged: 0, notMerged: 0, waiting: 1 });
      expect(await db.select().from(sourceRecords).where(like(sourceRecords.externalId, TEST_KEYS))).toEqual([]);
    });

    it('refuses a game named by two ids, or by none', async () => {
      await expect(seedLudilist(db, [{ ...summaryOnly(key), bggId: FIRST_TEST_ID + 50 }], noTerms)).rejects.toThrow('Seed Test Toutim');
      await expect(seedLudilist(db, [{ ...summaryOnly(key), wikidata: `Q${FIRST_TEST_ID + 50}` }], noTerms)).rejects.toThrow('Seed Test Toutim');
      await expect(seedLudilist(db, [{ name: 'Seed Test None' }], noTerms)).rejects.toThrow('Seed Test None');
    });
  });

  describe('games named by their Wikidata item', () => {
    const qid = `Q${FIRST_TEST_ID + 60}`;
    // A game Wikidata knows without a BGG id, as the Wikidata import saves it.
    const wikidataGame = (crossIds: SourceGame['crossIds'] = {}): SourceGame => ({
      source: 'wikidata',
      externalId: qid,
      name: 'Seed Test Wikidata Game',
      titles: {},
      yearPublished: 1998,
      minPlayers: 2,
      maxPlayers: 8,
      minPlaytime: null,
      maxPlaytime: null,
      minAge: null,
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
      crossIds,
    });
    const byItem: LudilistGame = { wikidata: qid, name: 'Seed Test Wikidata Game', age: 10, checkedAgainst: ['https://example.com/a'], summary: { fr: 'Résumé.', en: 'Summary.' } };

    it('should give its summary and facts to the game Wikidata created when named by its item', async () => {
      const gameId = await saveSourceGame(db, wikidataGame());

      expect(await seedLudilist(db, [byItem], noTerms)).toEqual({ saved: 1, unchanged: 0, notMerged: 0, waiting: 0 });
      expect((await db.select().from(games).where(eq(games.id, gameId!)))[0]).toMatchObject({ minAge: 10, maxPlayers: 8 });
      const summaries = await db.select({ summary: gameTranslations.summary }).from(gameTranslations).where(eq(gameTranslations.gameId, gameId!));
      expect(summaries.map((t) => t.summary).sort()).toEqual(['Résumé.', 'Summary.']);
    });

    it('should wait, creating nothing, when no game has that Wikidata item yet', async () => {
      expect(await seedLudilist(db, [byItem], noTerms)).toEqual({ saved: 0, unchanged: 0, notMerged: 0, waiting: 1 });
      expect(await db.select().from(sourceRecords).where(eq(sourceRecords.externalId, qid))).toEqual([]);
    });

    it('should replace the facts and summary of a game whose entry is now named by another of its ids', async () => {
      const bggId = FIRST_TEST_ID + 35;
      await saveSourceGame(db, wikidataGame({ bgg: String(bggId) }));
      await seedLudilist(db, [byItem], noTerms);

      const renamed = { ...ludilistGame(bggId), age: 12, summary: { fr: 'Résumé réécrit.', en: 'Rewritten summary.' } };
      expect(await seedLudilist(db, [renamed], noTerms)).toMatchObject({ saved: 1, notMerged: 0 });

      const game = await gameOf(bggId);
      expect(game.minAge).toBe(12);
      const records = await db.select().from(gameIdentifiers).where(eq(gameIdentifiers.gameId, game.id));
      expect(records.filter((r) => r.source === 'ludilist').map((r) => r.externalId)).toEqual([String(bggId)]);
      expect(await seedLudilist(db, [renamed], noTerms)).toMatchObject({ saved: 0, unchanged: 1 });
    });

    it('should stop at the second entry when two entries name the same game by its BGG id and its Wikidata item', async () => {
      await saveSourceGame(db, wikidataGame({ bgg: String(FIRST_TEST_ID + 60) }));

      await expect(seedLudilist(db, [ludilistGame(FIRST_TEST_ID + 60), byItem], noTerms)).rejects.toThrow('name the same game');
    });
  });
});
