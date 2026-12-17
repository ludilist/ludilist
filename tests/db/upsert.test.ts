import { readFileSync } from 'node:fs';
import { and, eq, inArray, like, or, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { isUnchanged, loadLinkedRecords, mergeGame, saveSourceGame, touchRecords } from '../../scripts/lib/upsert';
import {
  gameEditions,
  gameIdentifiers,
  gameRatings,
  games,
  gameSlugs,
  gameTerms,
  gameTranslations,
  people,
  publishers,
  sourceRecords,
  termTranslations,
  terms,
} from '../../src/lib/db/schema';
import type { SourceGame } from '../../src/lib/sources';

// Tests against a real, migrated PostgreSQL database, skipped without DATABASE_URL.
// External ids from 990,000,000 to 990,999,999 and "Upsert Test" names: nothing touches real data.
const FIRST_TEST_ID = 990_000_000;
const TEST_IDS = '990______';
const id = (n: number) => String(FIRST_TEST_ID + n);

const record = (overrides: Partial<SourceGame> = {}): SourceGame => ({
  source: 'wikidata',
  externalId: id(1),
  name: 'Upsert Test Game',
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
  rating: { rank: 100, average: 7.5, bayesAverage: 7.1, usersRated: 1000, weight: 2.1 },
  notability: null,
  crossIds: {},
  ...overrides,
});

describe.skipIf(!process.env.DATABASE_URL)('saveSourceGame (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  // Opened here rather than at file load: without DATABASE_URL, openDb() would throw before skipIf applies.
  beforeAll(() => {
    ({ db, close } = openDb());
  });

  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, TEST_IDS));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, TEST_IDS));
    await db.delete(terms).where(or(sql`${terms.bggId}::text like ${TEST_IDS}`, like(terms.slug, 'upsert-test-%')));
    await db.delete(people).where(or(sql`${people.bggId}::text like ${TEST_IDS}`, like(people.slug, 'upsert-test-%')));
    await db.delete(publishers).where(sql`${publishers.bggId}::text like ${TEST_IDS}`);
  });
  afterAll(() => close());

  it("should keep the images of a publisher's website on the game of their BGG id, and drop them with the record's", async () => {
    const image = {
      tag: 'box-3d' as const,
      url: 'https://images.example/a.webp',
      mediumUrl: 'https://images.example/a-640.webp',
      thumbnailUrl: 'https://images.example/a-thumb.webp',
      width: 1200,
      height: 900,
    };
    const imagesOf = async (gameId: number) => (await db.select({ images: games.images }).from(games).where(eq(games.id, gameId)))[0]!.images;
    const gameId = (await saveSourceGame(db, record({ source: 'bgg', externalId: id(40) })))!;
    expect(await imagesOf(gameId)).toEqual([]);

    const site = record({ source: 'site-upsert-test', externalId: id(40), rating: null, crossIds: { bgg: id(40) }, imageUrl: image.url, images: [image] });
    expect(await saveSourceGame(db, site)).toBe(gameId);
    expect(await imagesOf(gameId)).toEqual([image]);

    await saveSourceGame(db, { ...site, imageUrl: null, images: undefined });
    expect(await imagesOf(gameId)).toEqual([]);
  });

  it('should never give a new game the former address of another', async () => {
    const other = (await saveSourceGame(db, record({ externalId: id(60), name: 'Upsert Test Other' })))!;
    await db.insert(gameSlugs).values({ locale: 'fr', slug: 'upsert-test-former', gameId: other });

    const gameId = (await saveSourceGame(db, record({ externalId: id(61), name: 'Upsert Test Former', yearPublished: 2020 })))!;

    const slugs = await db
      .select({ locale: gameTranslations.locale, slug: gameTranslations.slug })
      .from(gameTranslations)
      .where(eq(gameTranslations.gameId, gameId));
    expect(Object.fromEntries(slugs.map((s) => [s.locale, s.slug]))).toEqual({ fr: 'upsert-test-former-2020', en: 'upsert-test-former' });
  });

  describe('date of the last change', () => {
    const changedAt = async (gameId: number) => (await db.select({ changedAt: games.changedAt }).from(games).where(eq(games.id, gameId)))[0]!.changedAt;
    const mergeAgain = (gameId: number) => db.transaction((tx) => mergeGame(tx, gameId));

    it('should keep the date of the last change when the same content is merged again', async () => {
      const gameId = (await saveSourceGame(db, record({ externalId: id(80) })))!;
      await db
        .update(games)
        .set({ changedAt: new Date('2020-01-01') })
        .where(eq(games.id, gameId));

      await mergeAgain(gameId);

      expect((await changedAt(gameId)).getFullYear()).toBe(2020);
    });

    it('should move the date of the last change when a source changes what the page shows', async () => {
      const gameId = (await saveSourceGame(db, record({ externalId: id(81) })))!;
      await db
        .update(games)
        .set({ changedAt: new Date('2020-01-01') })
        .where(eq(games.id, gameId));

      await saveSourceGame(db, record({ externalId: id(81), maxPlayers: 5 }));

      expect((await changedAt(gameId)).getFullYear()).toBeGreaterThan(2020);
    });

    it('should move the date of the last change of an expansion when its base game arrives', async () => {
      const expansionId = (await saveSourceGame(db, record({ externalId: id(84), name: 'Upsert Test Waiting', expansionOf: id(83) })))!;
      await db
        .update(games)
        .set({ changedAt: new Date('2020-01-01') })
        .where(eq(games.id, expansionId));

      await saveSourceGame(db, record({ externalId: id(83) }));

      expect((await changedAt(expansionId)).getFullYear()).toBeGreaterThan(2020);
    });

    it('should not move the date of a game merged before the fingerprint existed, only record its fingerprint', async () => {
      const gameId = (await saveSourceGame(db, record({ externalId: id(82) })))!;
      await db
        .update(games)
        .set({ changedAt: new Date('2020-01-01'), mergeHash: null })
        .where(eq(games.id, gameId));

      await mergeAgain(gameId);

      const [game] = await db.select().from(games).where(eq(games.id, gameId));
      expect(game!.changedAt.getFullYear()).toBe(2020);
      expect(game!.mergeHash).not.toBeNull();
    });
  });

  describe('a record saved again unchanged', () => {
    it('keeps its game as merged, only moving its dates', async () => {
      const gameId = await saveSourceGame(db, record({ externalId: id(70) }));
      await db
        .update(games)
        .set({ name: 'Upsert Test Edited By Hand', updatedAt: new Date('2020-01-01') })
        .where(eq(games.id, gameId!));
      await db
        .update(sourceRecords)
        .set({ fetchedAt: new Date('2020-01-01') })
        .where(eq(sourceRecords.externalId, id(70)));

      const again = await saveSourceGame(db, record({ externalId: id(70) }));

      expect(again).toBe(gameId);
      const [game] = await db.select().from(games).where(eq(games.id, gameId!));
      expect(game!.name).toBe('Upsert Test Edited By Hand');
      expect(game!.updatedAt.getFullYear()).toBeGreaterThan(2020);
      const [stored] = await db
        .select()
        .from(sourceRecords)
        .where(eq(sourceRecords.externalId, id(70)));
      expect(stored!.fetchedAt.getFullYear()).toBeGreaterThan(2020);
    });

    it('merges its game again once the record changes', async () => {
      const gameId = await saveSourceGame(db, record({ externalId: id(71) }));
      await db.update(games).set({ name: 'Upsert Test Edited By Hand' }).where(eq(games.id, gameId!));

      await saveSourceGame(db, record({ externalId: id(71), maxPlayers: 5 }));

      const [game] = await db.select().from(games).where(eq(games.id, gameId!));
      expect(game).toMatchObject({ name: 'Upsert Test Game', maxPlayers: 5 });
    });

    it('gives a game back to a record whose game was deleted', async () => {
      const gameId = await saveSourceGame(db, record({ externalId: id(72) }));
      await db.delete(games).where(eq(games.id, gameId!));

      const again = await saveSourceGame(db, record({ externalId: id(72) }));

      expect(again).not.toBeNull();
      expect(again).not.toBe(gameId);
    });
  });

  const gameOf = async (gameId: number) => (await db.select().from(games).where(eq(games.id, gameId)))[0]!;
  const identifiersOf = async (gameId: number) =>
    (await db.select().from(gameIdentifiers).where(eq(gameIdentifiers.gameId, gameId))).map((r) => `${r.source}:${r.externalId}`).sort();

  describe('linking records to games', () => {
    it('attaches a Wikidata record to the game created from Ludilist data, through the BGG id both state', async () => {
      const ludilistGame = await saveSourceGame(db, record({ source: 'ludilist', externalId: id(1), name: 'Upsert Test Ludilist', crossIds: { bgg: id(1) } }));

      const wikidataGame = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(2), name: 'Upsert Test Real', crossIds: { bgg: id(1) } }));

      expect(wikidataGame).toBe(ludilistGame);
      expect(await identifiersOf(ludilistGame!)).toEqual([`bgg:${id(1)}`, `ludilist:${id(1)}`, `wikidata:${id(2)}`]);
      expect(await gameOf(ludilistGame!)).toMatchObject({ name: 'Upsert Test Real' });
    });

    it('creates no duplicate when the same record is saved again', async () => {
      const first = await saveSourceGame(db, record());
      const again = await saveSourceGame(db, record({ minAge: 12 }));

      expect(again).toBe(first);
      expect(await gameOf(first!)).toMatchObject({ minAge: 12 });
      const stored = await db.select().from(sourceRecords).where(like(sourceRecords.externalId, TEST_IDS));
      expect(stored).toHaveLength(1);
    });

    it('merges nothing when a new record states ids of two different games, but keeps the record', async () => {
      const a = await saveSourceGame(db, record({ source: 'ludilist', externalId: id(10), name: 'Upsert Test A', crossIds: { bgg: id(10) } }));
      const b = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(11), name: 'Upsert Test B' }));

      const result = await saveSourceGame(db, record({ source: 'ludilist', externalId: id(12), crossIds: { bgg: id(10), wikidata: id(11) } }));

      expect(result).toBeNull();
      expect((await gameOf(a!)).name).toBe('Upsert Test A');
      expect((await gameOf(b!)).name).toBe('Upsert Test B');
      const [stored] = await db
        .select()
        .from(sourceRecords)
        .where(and(eq(sourceRecords.source, 'ludilist'), eq(sourceRecords.externalId, id(12))));
      expect(stored?.payload.crossIds).toEqual({ bgg: id(10), wikidata: id(11) });
    });

    it('never gives a game a second id from the same source', async () => {
      const game = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(15), name: 'Upsert Test One', crossIds: { bgg: id(16) } }));

      const other = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(17), name: 'Upsert Test Other', crossIds: { bgg: id(16) } }));

      expect(other).toBeNull();
      expect(await identifiersOf(game!)).toEqual([`bgg:${id(16)}`, `wikidata:${id(15)}`]);
      expect((await gameOf(game!)).name).toBe('Upsert Test One');
    });

    it('does not take a cross id when the game already has another id from that source', async () => {
      const game = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(18), crossIds: { bgg: id(19) } }));

      await saveSourceGame(db, record({ source: 'wikidata', externalId: id(18), crossIds: { bgg: id(20) } }));

      expect(await identifiersOf(game!)).toEqual([`bgg:${id(19)}`, `wikidata:${id(18)}`]);
    });

    it('keeps a record on its own game and ignores a cross id that belongs to another game', async () => {
      const a = await saveSourceGame(db, record({ source: 'ludilist', externalId: id(13), name: 'Upsert Test A', crossIds: { bgg: id(13) } }));
      const b = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(14), name: 'Upsert Test B' }));

      const result = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(14), name: 'Upsert Test B2', crossIds: { bgg: id(13) } }));

      expect(result).toBe(b);
      expect((await gameOf(b!)).name).toBe('Upsert Test B2');
      expect(await identifiersOf(a!)).toEqual([`bgg:${id(13)}`, `ludilist:${id(13)}`]);
      expect(await identifiersOf(b!)).toEqual([`wikidata:${id(14)}`]);
    });
  });

  describe('merged values', () => {
    it('takes the facts Ludilist checked over Wikidata, saved after them, but keeps the Wikidata name', async () => {
      const gameId = await saveSourceGame(
        db,
        record({ source: 'wikidata', externalId: id(21), name: 'Upsert Test Real', minAge: 10, crossIds: { bgg: id(20) } }),
      );

      await saveSourceGame(db, record({ source: 'ludilist', externalId: id(20), name: 'Upsert Test Ludilist', minAge: 99, crossIds: { bgg: id(20) } }));

      expect(await gameOf(gameId!)).toMatchObject({ name: 'Upsert Test Real', minAge: 99 });
      expect((await gameOf(gameId!)).provenance).toMatchObject({ name: 'wikidata', minAge: 'ludilist' });
    });

    it('stores one rating per rating site', async () => {
      const gameId = await saveSourceGame(db, record());

      const ratings = await db.select().from(gameRatings).where(eq(gameRatings.gameId, gameId!));
      expect(ratings).toEqual([{ gameId, source: 'wikidata', rank: 100, average: 7.5, bayesAverage: 7.1, usersRated: 1000, weight: 2.1 }]);
    });
  });

  describe('terms', () => {
    const mechanicsOf = (bggId: number) =>
      db
        .select({ id: terms.id, slug: terms.slug, name: terms.name })
        .from(terms)
        .where(and(eq(terms.kind, 'mechanic'), eq(terms.bggId, bggId)));

    it('keeps the same term, slug and translation when a source renames a mechanic of the same BGG id', async () => {
      const termBggId = FIRST_TEST_ID + 41;
      await saveSourceGame(db, record({ mechanics: [{ name: 'Upsert Test Card Drafting', bggId: termBggId }] }));
      const [before] = await mechanicsOf(termBggId);
      await db.insert(termTranslations).values({ termId: before!.id, locale: 'fr', name: 'Draft de cartes' });

      const gameId = await saveSourceGame(db, record({ mechanics: [{ name: 'Upsert Test Open Drafting', bggId: termBggId }] }));

      expect(await mechanicsOf(termBggId)).toEqual([{ id: before!.id, slug: 'upsert-test-card-drafting', name: 'Upsert Test Open Drafting' }]);
      const [translation] = await db.select().from(termTranslations).where(eq(termTranslations.termId, before!.id));
      expect(translation?.name).toBe('Draft de cartes');
      const links = await db.select().from(gameTerms).where(eq(gameTerms.gameId, gameId!));
      expect(links.map((l) => l.termId)).toEqual([before!.id]);
    });

    it('attaches the BGG id to a term first created without one, by its English name', async () => {
      const [termWithoutId] = await db
        .insert(terms)
        .values({ kind: 'mechanic', slug: 'upsert-test-tile-placement', name: 'Upsert Test Tile Placement' })
        .returning({ id: terms.id });

      await saveSourceGame(db, record({ mechanics: [{ name: 'Upsert Test Tile Placement', bggId: FIRST_TEST_ID + 2002 }] }));

      expect(await mechanicsOf(FIRST_TEST_ID + 2002)).toEqual([
        { id: termWithoutId!.id, slug: 'upsert-test-tile-placement', name: 'Upsert Test Tile Placement' },
      ]);
    });
  });

  describe('people', () => {
    const nameOf = async (slug: string) => (await db.select({ name: people.name }).from(people).where(eq(people.slug, slug)))[0]?.name;

    it('should replace a name first written in capitals by the same name written normally', async () => {
      await saveSourceGame(db, record({ externalId: id(50), designers: [{ name: 'Upsert Test LENAIN-BRAGARD' }] }));

      await saveSourceGame(db, record({ externalId: id(51), designers: [{ name: 'Upsert Test Lenain-Bragard' }] }));

      expect(await nameOf('upsert-test-lenain-bragard')).toBe('Upsert Test Lenain-Bragard');
    });

    it('should keep a name written normally when another source writes it in capitals', async () => {
      await saveSourceGame(db, record({ externalId: id(52), designers: [{ name: 'Upsert Test Tasaka' }] }));

      await saveSourceGame(db, record({ externalId: id(53), designers: [{ name: 'Upsert Test TASAKA' }] }));

      expect(await nameOf('upsert-test-tasaka')).toBe('Upsert Test Tasaka');
    });

    const peopleNamed = (prefix: string) =>
      db
        .select({ slug: people.slug, name: people.name, bggId: people.bggId, wikidataId: people.wikidataId })
        .from(people)
        .where(like(people.slug, `${prefix}%`));

    it('should give a person first known by name the Wikidata item a later source states', async () => {
      await saveSourceGame(db, record({ externalId: id(54), designers: [{ name: 'Upsert Test Cathala' }] }));

      await saveSourceGame(db, record({ externalId: id(55), designers: [{ name: 'Upsert Test Cathala', bggId: null, wikidata: 'Q990000055' }] }));

      expect(await peopleNamed('upsert-test-cathala')).toEqual([
        { slug: 'upsert-test-cathala', name: 'Upsert Test Cathala', bggId: null, wikidataId: 'Q990000055' },
      ]);
    });

    it('should keep two namesakes with different Wikidata items apart, the second under a suffixed slug', async () => {
      await saveSourceGame(db, record({ externalId: id(56), designers: [{ name: 'Upsert Test Martin', wikidata: 'Q990000056' }] }));

      await saveSourceGame(db, record({ externalId: id(57), designers: [{ name: 'Upsert Test Martin', wikidata: 'Q990000057' }] }));

      expect((await peopleNamed('upsert-test-martin')).map((p) => [p.slug, p.wikidataId]).sort()).toEqual([
        ['upsert-test-martin', 'Q990000056'],
        ['upsert-test-martin-q990000057', 'Q990000057'],
      ]);
    });

    it('should find a person known by BGG id when Wikidata states the same id with its item', async () => {
      await saveSourceGame(db, record({ externalId: id(58), designers: [{ name: 'Upsert Test Knizia', bggId: FIRST_TEST_ID + 58 }] }));

      await saveSourceGame(db, record({ externalId: id(59), designers: [{ name: 'Upsert Test Knizia', bggId: FIRST_TEST_ID + 58, wikidata: 'Q990000058' }] }));

      expect(await peopleNamed('upsert-test-knizia')).toEqual([
        { slug: 'upsert-test-knizia', name: 'Upsert Test Knizia', bggId: FIRST_TEST_ID + 58, wikidataId: 'Q990000058' },
      ]);
    });

    it('should not fail when the Wikidata item and the BGG id a source states belong to two people already', async () => {
      await saveSourceGame(db, record({ externalId: id(62), designers: [{ name: 'Upsert Test Faidutti', wikidata: 'Q990000062' }] }));
      await saveSourceGame(db, record({ externalId: id(63), designers: [{ name: 'Upsert Test B. Faidutti', bggId: FIRST_TEST_ID + 63 }] }));

      await saveSourceGame(
        db,
        record({ externalId: id(64), designers: [{ name: 'Upsert Test Faidutti', bggId: FIRST_TEST_ID + 63, wikidata: 'Q990000062' }] }),
      );

      expect((await peopleNamed('upsert-test-')).map((p) => [p.slug, p.bggId, p.wikidataId]).sort()).toEqual([
        ['upsert-test-b-faidutti', FIRST_TEST_ID + 63, null],
        ['upsert-test-faidutti', null, 'Q990000062'],
      ]);
    });

    it('should find a person by Wikidata item under another spelling, and keep its slug', async () => {
      await saveSourceGame(db, record({ externalId: id(60), designers: [{ name: 'Upsert Test Bauza', wikidata: 'Q990000060' }] }));

      await saveSourceGame(db, record({ externalId: id(61), designers: [{ name: 'Upsert Test Antoine Bauza', wikidata: 'Q990000060' }] }));

      expect(await peopleNamed('upsert-test-')).toEqual([
        { slug: 'upsert-test-bauza', name: 'Upsert Test Antoine Bauza', bggId: null, wikidataId: 'Q990000060' },
      ]);
    });
  });

  describe('slugs', () => {
    const slugsOf = async (gameId: number) => {
      const rows = await db.select().from(gameTranslations).where(eq(gameTranslations.gameId, gameId));
      return Object.fromEntries(rows.map((r) => [r.locale, { slug: r.slug, title: r.title }]));
    };

    it('gives a new game one slug per language, from the translated title or else the original name', async () => {
      const gameId = await saveSourceGame(db, record({ name: 'Upsert Test Ticket', titles: { fr: 'Upsert Test Les Aventuriers' } }));

      expect(await slugsOf(gameId!)).toEqual({
        fr: { slug: 'upsert-test-les-aventuriers', title: 'Upsert Test Les Aventuriers' },
        en: { slug: 'upsert-test-ticket', title: null },
      });
    });

    it('never changes a slug when the name or a title changes later, but updates the title', async () => {
      const gameId = await saveSourceGame(db, record({ name: 'Upsert Test Before' }));

      await saveSourceGame(db, record({ name: 'Upsert Test After', titles: { fr: 'Upsert Test Après' } }));

      expect(await slugsOf(gameId!)).toEqual({
        fr: { slug: 'upsert-test-before', title: 'Upsert Test Après' },
        en: { slug: 'upsert-test-before', title: null },
      });
    });

    it('adds the year, then the Ludilist id, when a slug is already taken in that language', async () => {
      const clash = (n: number) => record({ externalId: id(100 + n), name: 'Upsert Test Clash', yearPublished: 2020 });
      await saveSourceGame(db, clash(1));
      const second = await saveSourceGame(db, clash(2));
      const third = await saveSourceGame(db, clash(3));

      expect((await slugsOf(second!)).fr?.slug).toBe('upsert-test-clash-2020');
      expect((await slugsOf(third!)).fr?.slug).toBe(`upsert-test-clash-${third}`);
    });

    it('creates the missing language rows of an existing game when merged again, as `pnpm merge` does for a newly opened language', async () => {
      const gameId = await saveSourceGame(db, record({ name: 'Upsert Test Late' }));
      await db.delete(gameTranslations).where(and(eq(gameTranslations.gameId, gameId!), eq(gameTranslations.locale, 'en')));

      await db.transaction((tx) => mergeGame(tx, gameId!));

      expect((await slugsOf(gameId!)).en?.slug).toBe('upsert-test-late');
    });
  });

  describe('expansions', () => {
    const base = () => record({ source: 'wikidata', externalId: id(1), name: 'Upsert Test Base' });
    const expansion = () => record({ source: 'wikidata', externalId: id(2), name: 'Upsert Test Expansion', expansionOf: id(1) });

    it('should link an expansion to its base game through the base Wikidata id', async () => {
      const baseId = await saveSourceGame(db, base());
      const expansionId = await saveSourceGame(db, expansion());

      expect((await gameOf(expansionId!)).baseGameId).toBe(baseId);
      expect((await gameOf(expansionId!)).provenance.baseGame).toBe('wikidata');
      expect((await gameOf(baseId!)).baseGameId).toBeNull();
    });

    it('should link an expansion saved before its base game once the base arrives', async () => {
      const expansionId = await saveSourceGame(db, expansion());
      expect((await gameOf(expansionId!)).baseGameId).toBeNull();

      const baseId = await saveSourceGame(db, base());
      expect((await gameOf(expansionId!)).baseGameId).toBe(baseId);
    });
  });

  describe('BoardGameGeek records', () => {
    it("should join the Wikidata game that gives the record's BGG id", async () => {
      const gameId = await saveSourceGame(db, record({ source: 'wikidata', externalId: id(20), name: 'Upsert Test BGG', crossIds: { bgg: id(21) } }));
      expect(await saveSourceGame(db, record({ source: 'bgg', externalId: id(21), name: 'Upsert Test BGG', yearPublished: 2001 }))).toBe(gameId);
      expect((await gameOf(gameId!)).provenance.yearPublished).toBe('bgg');
    });

    it('should create the game when no other source knows it', async () => {
      const gameId = await saveSourceGame(db, record({ source: 'bgg', externalId: id(22), name: 'Upsert Test BGG Only' }));
      expect((await gameOf(gameId!)).name).toBe('Upsert Test BGG Only');
    });

    it('should link an expansion to its base game through the base BGG id, even when the expansion comes first', async () => {
      const expansionId = await saveSourceGame(db, record({ source: 'bgg', externalId: id(24), name: 'Upsert Test BGG Expansion', expansionOf: id(23) }));
      expect((await gameOf(expansionId!)).baseGameId).toBeNull();

      const baseId = await saveSourceGame(db, record({ source: 'bgg', externalId: id(23), name: 'Upsert Test BGG Base' }));
      expect((await gameOf(expansionId!)).baseGameId).toBe(baseId);
    });
  });

  describe('editions', () => {
    const editionsOf = async (gameId: number) =>
      (await db.select().from(gameEditions).where(eq(gameEditions.gameId, gameId)).orderBy(gameEditions.editionKey)).map(
        ({ editionKey, ean, source, languages, format, released, boxHeight, contents }) => ({
          editionKey,
          ean,
          source,
          languages,
          format,
          released,
          boxHeight,
          contents,
        }),
      );

    it('should store the editions of a game, then replace them with the next ones its sources list', async () => {
      const gameId = await saveSourceGame(
        db,
        record({
          source: 'wikidata',
          editions: [
            {
              editionKey: '9930000000027',
              ean: '9930000000027',
              title: 'Upsert Test Mini',
              languages: ['fr'],
              format: 'mini',
              released: '2024-03-01',
              box: [150, 95, 50],
              contents: ['66 cartes'],
            },
            { editionKey: '9930000000010', ean: '9930000000010', title: 'Upsert Test', languages: ['de', 'en'] },
          ],
        }),
      );
      expect(await editionsOf(gameId!)).toEqual([
        {
          editionKey: '9930000000010',
          ean: '9930000000010',
          source: 'wikidata',
          languages: ['de', 'en'],
          format: null,
          released: null,
          boxHeight: null,
          contents: [],
        },
        {
          editionKey: '9930000000027',
          ean: '9930000000027',
          source: 'wikidata',
          languages: ['fr'],
          format: 'mini',
          released: '2024-03-01',
          boxHeight: 150,
          contents: ['66 cartes'],
        },
      ]);

      await saveSourceGame(
        db,
        record({ source: 'wikidata', editions: [{ editionKey: '9930000000010', ean: '9930000000010', title: 'Upsert Test', languages: ['de'] }] }),
      );
      expect(await editionsOf(gameId!)).toEqual([
        {
          editionKey: '9930000000010',
          ean: '9930000000010',
          source: 'wikidata',
          languages: ['de'],
          format: null,
          released: null,
          boxHeight: null,
          contents: [],
        },
      ]);
    });

    it('should store an edition without a barcode under its key', async () => {
      const gameId = await saveSourceGame(db, record({ source: 'wikidata', editions: [{ editionKey: 'mini', title: 'Mini', languages: [] }] }));
      expect(await editionsOf(gameId!)).toMatchObject([{ editionKey: 'mini', ean: null }]);
    });

    it('should store two editions without a barcode', async () => {
      const gameId = await saveSourceGame(
        db,
        record({
          source: 'wikidata',
          editions: [
            { editionKey: 'mini', title: 'Mini', languages: [] },
            { editionKey: 'grand-format', title: 'Grand format', languages: [] },
          ],
        }),
      );
      expect((await editionsOf(gameId!)).map((e) => e.editionKey)).toEqual(['grand-format', 'mini']);
    });

    it('should store an edition with a barcode under it', async () => {
      const gameId = await saveSourceGame(
        db,
        record({ source: 'wikidata', editions: [{ editionKey: '9930000000010', ean: '9930000000010', title: 'Upsert Test', languages: [] }] }),
      );
      const [edition] = await editionsOf(gameId!);
      expect(edition!.editionKey).toBe(edition!.ean);
    });

    it('should merge a stored record saved before editions had keys once the migration has backfilled them', async () => {
      const gameId = await saveSourceGame(
        db,
        record({
          source: 'wikidata',
          editions: [
            { editionKey: '9930000000027', ean: '9930000000027', title: 'Upsert Test Mini', languages: ['fr'] },
            { editionKey: '9930000000010', ean: '9930000000010', title: 'Upsert Test', languages: ['de'] },
          ],
        }),
      );
      await db.execute(sql`
        update source_records set payload = jsonb_set(payload, '{editions}', (select jsonb_agg(e - 'editionKey') from jsonb_array_elements(payload->'editions') e))
        where source = 'wikidata' and external_id = ${id(1)}`);

      const migration = readFileSync(new URL('../../drizzle/0020_edition_keys.sql', import.meta.url), 'utf8');
      const backfill = migration.split('--> statement-breakpoint').find((statement) => statement.includes('UPDATE "source_records"'))!;
      await db.execute(sql.raw(backfill));
      await db.transaction((tx) => mergeGame(tx, gameId!));

      expect((await editionsOf(gameId!)).map((e) => [e.editionKey, e.ean])).toEqual([
        ['9930000000010', '9930000000010'],
        ['9930000000027', '9930000000027'],
      ]);
    });
  });
  describe('records an import can skip', () => {
    const key = (n: number) => `wikidata:${id(n)}`;

    it('should find a record unchanged after its trip through the database, optional fields left undefined included', async () => {
      const saved = record({ externalId: id(90), url: undefined, eans: ['3000000000901'] });
      await saveSourceGame(db, saved);

      const stored = await loadLinkedRecords(db, ['wikidata']);

      expect(isUnchanged(stored.get(key(90)), saved)).toBe(true);
      expect(isUnchanged(stored.get(key(90)), { ...saved, maxPlayers: 5 })).toBe(false);
    });

    it('should not offer a new record, or one kept without a game, as unchanged', async () => {
      await db.insert(sourceRecords).values({ source: 'wikidata', externalId: id(91), payload: record({ externalId: id(91) }) });

      const stored = await loadLinkedRecords(db, ['wikidata']);

      expect(stored.has(key(91))).toBe(false);
      expect(isUnchanged(stored.get(key(92)), record({ externalId: id(92) }))).toBe(false);
    });

    it('should move the fetch date of skipped records and the update date of their games, and nothing else', async () => {
      const gameId = (await saveSourceGame(db, record({ externalId: id(93) })))!;
      const old = new Date('2020-01-01');
      await db
        .update(sourceRecords)
        .set({ fetchedAt: old })
        .where(eq(sourceRecords.externalId, id(93)));
      await db.update(games).set({ updatedAt: old, changedAt: old }).where(eq(games.id, gameId));

      await touchRecords(db, 'wikidata', [id(93)]);

      const [rec] = await db
        .select()
        .from(sourceRecords)
        .where(eq(sourceRecords.externalId, id(93)));
      const [game] = await db.select().from(games).where(eq(games.id, gameId));
      expect(rec!.fetchedAt.getFullYear()).toBeGreaterThan(2020);
      expect(game!.updatedAt.getFullYear()).toBeGreaterThan(2020);
      expect(game!.changedAt.getFullYear()).toBe(2020);
    });
  });
});
