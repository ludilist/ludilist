import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { joinGames, type GameRef } from '../../scripts/lib/join';
import { loadNamesakes } from '../../scripts/lib/namesakes';
import { saveSourceGame } from '../../scripts/lib/upsert';
import { gameNamedAs, getGame } from '../../src/lib/games';
import { contentLinks, gameIdentifiers, games, gameTranslations, people, sourceRecords } from '../../src/lib/db/schema';
import type { EditionImage, SourceGame } from '../../src/lib/sources';

// External ids from 994,000,000 to 994,999,999 (also behind a "Q"), and "Join Test" names.
const id = (n: number) => String(994_000_000 + n);
const catalogue = 'catalogue-join-test' as const;

const record = (overrides: Partial<SourceGame>): SourceGame => ({
  source: 'bgg',
  externalId: id(1),
  name: 'Join Test Kept',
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

const image: EditionImage = {
  tag: 'box-front',
  url: 'https://images.example/join.webp',
  mediumUrl: 'https://images.example/join-640.webp',
  thumbnailUrl: 'https://images.example/join-thumb.webp',
  width: 900,
  height: 900,
};
const kept = record({ rating: { rank: 100, average: 7.5, bayesAverage: 7.1, usersRated: 1000, weight: 2.1 } });
const other = record({
  source: catalogue,
  externalId: id(2),
  name: 'Join Test Autre boîte',
  yearPublished: 2026,
  imageUrl: image.url,
  thumbnailUrl: image.thumbnailUrl,
  imageCredit: { from: 'publisher', name: 'Éditions Exemple', pageUrl: null },
  eans: ['0994000000022'],
  editions: [{ editionKey: '0994000000022', ean: '0994000000022', title: 'AUTRE BOÎTE', languages: ['fr'], images: [image] }],
});
const keep: GameRef = ['bgg', id(1)];
const join: GameRef = [catalogue, id(2)];

describe.skipIf(!process.env.DATABASE_URL)('joinGames (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];

  beforeAll(() => {
    ({ db, close } = openDb());
  });
  afterEach(async () => {
    const testGames = db.select({ id: gameIdentifiers.gameId }).from(gameIdentifiers).where(like(gameIdentifiers.externalId, '%994______'));
    await db.delete(games).where(inArray(games.id, testGames));
    await db.delete(sourceRecords).where(like(sourceRecords.externalId, '%994______'));
    await db.delete(people).where(like(people.slug, 'join-test-%'));
  });
  afterAll(() => close());

  const save = async (r: SourceGame) => (await saveSourceGame(db, r))!;
  const gameOf = async ([source, externalId]: GameRef) =>
    (
      await db
        .select({ gameId: gameIdentifiers.gameId })
        .from(gameIdentifiers)
        .where(and(eq(gameIdentifiers.source, source), eq(gameIdentifiers.externalId, externalId)))
    )[0]?.gameId;
  const row = async (gameId: number) => (await db.select().from(games).where(eq(games.id, gameId)))[0];

  it('should give the kept game the ids, boxes, expansions and links of the other, whose page is gone', async () => {
    const keptId = await save(kept);
    const otherId = await save(other);
    const expansionId = await save(record({ source: catalogue, externalId: id(3), name: 'Join Test Expansion', expansionOf: id(2) }));
    await db
      .insert(contentLinks)
      .values({ gameId: otherId, locale: 'fr', kind: 'review', title: 'Critique', url: 'https://revue.example/a', sourceName: 'Revue Exemple' });

    expect(await joinGames(db, [{ keep, join: [join] }])).toEqual({ joined: 1, already: 0, waiting: 0, refused: 0 });

    expect(await row(otherId)).toBeUndefined();
    expect(await gameOf(join)).toBe(keptId);
    expect((await row(expansionId))!.baseGameId).toBe(keptId);
    const page = (await getGame(db, 'fr', 'join-test-kept'))!;
    expect(page).toMatchObject({ name: 'Join Test Kept', yearPublished: 2020, imageUrl: image.url, eans: ['0994000000022'] });
    expect(page.bggRating?.rank).toBe(100);
    expect(page.editions.map((e) => e.images)).toEqual([[image]]);
    expect(page.content.map((c) => c.url)).toEqual(['https://revue.example/a']);
    expect(page.expansions.map((e) => e.name)).toEqual(['Join Test Expansion']);
  });

  it("should lead the other page's address to the kept game in every language", async () => {
    await save(kept);
    await save(other);

    await joinGames(db, [{ keep, join: [join] }]);

    expect(await gameNamedAs(db, 'fr', 'join-test-autre-boite')).toBe('join-test-kept');
    expect(await gameNamedAs(db, 'en', 'join-test-autre-boite')).toBe('join-test-kept');
  });

  it('should change nothing the second time', async () => {
    const keptId = await save(kept);
    await save(other);
    await joinGames(db, [{ keep, join: [join] }]);
    const before = await row(keptId);

    expect(await joinGames(db, [{ keep, join: [join] }])).toEqual({ joined: 0, already: 1, waiting: 0, refused: 0 });
    expect(await row(keptId)).toEqual(before);
  });

  it('should keep one game when a later import changes the joined record', async () => {
    const keptId = await save(kept);
    await save(other);
    await joinGames(db, [{ keep, join: [join] }]);

    expect(await save({ ...other, minAge: 12 })).toBe(keptId);
    expect((await row(keptId))!.minAge).toBe(12);
  });

  it('should wait for a game the site does not have yet', async () => {
    const keptId = await save(kept);

    expect(await joinGames(db, [{ keep, join: [join] }])).toEqual({ joined: 0, already: 0, waiting: 1, refused: 0 });
    expect(await joinGames(db, [{ keep: join, join: [keep] }])).toEqual({ joined: 0, already: 0, waiting: 1, refused: 0 });
    expect(await gameOf(keep)).toBe(keptId);
  });

  it('should refuse to join a game and its own expansion', async () => {
    const base = await save(record({ source: catalogue, externalId: id(4), name: 'Join Test Base' }));
    const expansion = await save(record({ source: catalogue, externalId: id(5), name: 'Join Test Expansion', expansionOf: id(4) }));
    const refs: [GameRef, GameRef] = [
      [catalogue, id(4)],
      [catalogue, id(5)],
    ];

    expect(await joinGames(db, [{ keep: refs[0], join: [refs[1]] }])).toMatchObject({ joined: 0, refused: 1 });
    expect(await joinGames(db, [{ keep: refs[1], join: [refs[0]] }])).toMatchObject({ joined: 0, refused: 1 });
    expect([await gameOf(refs[0]), await gameOf(refs[1])]).toEqual([base, expansion]);
  });

  it("should rank the kept game's own record first among two of one source, after a later import too", async () => {
    const own = record({ source: 'wikidata', externalId: `Q${id(9)}`, name: 'Join Test Kept', yearPublished: 1992 });
    const twin = record({ source: 'wikidata', externalId: `Q${id(2)}`, name: 'Join Test Twin', yearPublished: 1999, minAge: 8 });
    await save(own);
    await save(twin);
    const ref: GameRef = ['wikidata', own.externalId];
    await joinGames(db, [{ keep: ref, join: [['wikidata', twin.externalId]] }]);
    // The kept game's row is now the last one, as after a restored backup: the order of rows must not decide.
    const [row] = await db.delete(gameIdentifiers).where(eq(gameIdentifiers.externalId, own.externalId)).returning();
    await db.insert(gameIdentifiers).values(row!);

    await save({ ...own, maxPlayers: 6 });

    const page = (await getGame(db, 'fr', 'join-test-kept'))!;
    expect(page).toMatchObject({ name: 'Join Test Kept', yearPublished: 1992, minAge: 10, maxPlayers: 6 });
    expect(page.sources.map((s) => s.url)).toEqual([`https://www.wikidata.org/wiki/Q${id(9)}`]);
  });

  it('should cite, of two records of one source, the one each value comes from', async () => {
    const cover = { imageUrl: 'https://images.example/box.jpg', thumbnailUrl: null, imageCredit: null };
    await save(record({ source: 'wikidata', externalId: `Q${id(1)}`, minAge: null }));
    await save(record({ source: 'wikidata', externalId: `Q${id(2)}`, name: 'Join Test Twin', titles: { fr: 'Jumeau' }, ...cover }));
    await joinGames(db, [{ keep: ['wikidata', `Q${id(1)}`], join: [['wikidata', `Q${id(2)}`]] }]);

    const { sources } = (await getGame(db, 'fr', 'join-test-kept'))!;
    const fieldsOf = (n: number) => sources.find((s) => s.url?.endsWith(`Q${id(n)}`))!.fields.sort();
    expect(fieldsOf(1)).toEqual(['name', 'players', 'playtime', 'yearPublished']);
    expect(fieldsOf(2)).toEqual(['image', 'minAge', 'title.fr']);
  });

  it("should take neither of a game's two Wikidata items for a namesake of it", async () => {
    const items = [1, 2].map((n) => record({ source: 'wikidata', externalId: `Q${id(n)}`, name: 'Join Test Kept' }));
    await save(items[0]!);
    await save({ ...items[1]!, yearPublished: 2021 });
    await joinGames(db, [{ keep: ['wikidata', `Q${id(1)}`], join: [['wikidata', `Q${id(2)}`]] }]);

    const namesakes = await loadNamesakes(db);
    expect(items.map((item) => namesakes.has(item))).toEqual([false, false]);
  });

  it("should show the kept game's rating, with its page, when both have one from the same site", async () => {
    await save(kept);
    await save(record({ externalId: id(7), name: 'Join Test Reprint', rating: { rank: 900, average: 6, bayesAverage: 5.9, usersRated: 50, weight: 2 } }));

    await joinGames(db, [{ keep, join: [['bgg', id(7)]] }]);

    expect((await getGame(db, 'fr', 'join-test-kept'))!.bggRating).toMatchObject({ rank: 100, url: `https://boardgamegeek.com/boardgame/${id(1)}` });
  });

  it('should keep the former addresses of a game that is joined in turn', async () => {
    await save(kept);
    await save(other);
    await save(record({ source: 'wikidata', externalId: `Q${id(6)}`, name: 'Join Test Last' }));
    await joinGames(db, [{ keep, join: [join] }]);

    await joinGames(db, [{ keep: ['wikidata', `Q${id(6)}`], join: [keep] }]);

    expect(await gameNamedAs(db, 'fr', 'join-test-autre-boite')).toBe('join-test-last');
    expect(await gameNamedAs(db, 'fr', 'join-test-kept')).toBe('join-test-last');
  });

  describe("Ludilist's record", () => {
    const ludilist = (externalId: string, link: GameRef, minAge: number) =>
      record({ source: 'ludilist', externalId, name: 'Join Test', minAge, crossIds: { [link[0]]: link[1] } });

    it('should leave with the other page when the kept game has one', async () => {
      const keptId = await save(kept);
      await save(other);
      await save(ludilist(id(1), keep, 14));
      await save(ludilist(`${catalogue}:${id(2)}`, join, 7));

      await joinGames(db, [{ keep, join: [join] }]);

      expect(await gameOf(['ludilist', `${catalogue}:${id(2)}`])).toBeUndefined();
      expect(
        await db
          .select()
          .from(sourceRecords)
          .where(eq(sourceRecords.externalId, `${catalogue}:${id(2)}`)),
      ).toEqual([]);
      expect(await gameOf(['ludilist', id(1)])).toBe(keptId);
    });

    it('should follow to the kept game when it has none, with the summaries', async () => {
      const keptId = await save(kept);
      const otherId = await save(other);
      await save(ludilist(`${catalogue}:${id(2)}`, join, 7));
      await db.update(gameTranslations).set({ summary: 'Résumé.' }).where(eq(gameTranslations.gameId, otherId));

      await joinGames(db, [{ keep, join: [join] }]);

      expect(await gameOf(['ludilist', `${catalogue}:${id(2)}`])).toBe(keptId);
      expect((await getGame(db, 'fr', 'join-test-kept'))!.summary).toBe('Résumé.');
    });
  });
});
