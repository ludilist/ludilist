import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import {
  contentLinks,
  gameEans,
  gameEditions,
  gameIdentifiers,
  gamePeople,
  gameRatings,
  gamePublishers,
  games,
  gameSlugs,
  gameTerms,
  gameTranslations,
  people,
  catalogues,
  publishers,
  sourceRecords,
  terms,
  termTranslations,
} from '../../src/lib/db/schema';
import type { Filters } from '../../src/lib/filters';
import type { SourceGame } from '../../src/lib/sources';
import { gameNamedAs, getGame, listGames, listGameSlugs, listTopGames } from '../../src/lib/games';
import { countingDb } from './count-queries';

// BGG ids from 992,000,000 to 992,999,999.
const FIRST_TEST_ID = 992_000_000;
// A test catalogue: its publisher's name and date come from the catalogue registry (table `catalogues`).
const catalogueSource = 'catalogue-games-test' as const;
const cataloguePublisher = { name: 'Éditions Exemple', website: 'https://www.editions-exemple.example/', receivedAt: '2026-01-15' };

describe.skipIf(!process.env.DATABASE_URL)('game queries (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];
  let counter: ReturnType<typeof countingDb>;
  let testGameIds: number[];

  beforeAll(async () => {
    // Opened here rather than at file load: without DATABASE_URL, openDb() would throw before skipIf applies.
    let pool: Conn['pool'];
    ({ db, pool, close } = openDb());
    counter = countingDb(pool);
    await db
      .insert(catalogues)
      .values({ slug: 'games-test', ...cataloguePublisher })
      .onConflictDoNothing();
    const [second, first] = await db
      .insert(games)
      .values([
        { name: 'Top Test Second' },
        {
          name: 'Top Test First',
          yearPublished: 2020,
          minPlayers: 2,
          // Ahead of every other game in the list order, with its summary below.
          notability: 2_000_000_000,
          provenance: { yearPublished: 'wikidata', players: 'wikidata', designers: 'ludilist', minAge: catalogueSource },
        },
      ])
      .returning({ id: games.id });
    testGameIds = [second!.id, first!.id];
    await db.insert(gameIdentifiers).values([
      { gameId: second!.id, source: 'bgg', externalId: String(FIRST_TEST_ID + 1) },
      { gameId: first!.id, source: 'bgg', externalId: String(FIRST_TEST_ID + 2) },
      { gameId: first!.id, source: 'wikidata', externalId: 'Q992000002' },
      { gameId: first!.id, source: catalogueSource, externalId: 'Q992000002' },
    ]);
    await db.insert(gameTranslations).values([
      { gameId: first!.id, locale: 'fr', slug: 'premier-du-test', title: 'Premier du test', summary: 'Résumé.' },
      { gameId: first!.id, locale: 'en', slug: 'top-test-first', summary: 'Summary.' },
      { gameId: second!.id, locale: 'fr', slug: 'top-test-second' },
      { gameId: second!.id, locale: 'en', slug: 'top-test-second' },
    ]);
    // The catalogue gives the game's page on the publisher's website.
    await db.insert(sourceRecords).values({
      source: catalogueSource,
      externalId: 'Q992000002',
      payload: { url: 'https://www.editions-exemple.example/jeu/premier-du-test' } as SourceGame,
      fetchedAt: new Date('2000-01-01'),
    });
    await db.insert(gameEans).values([
      { gameId: first!.id, ean: '0992000000024' },
      { gameId: first!.id, ean: '0992000000017' },
    ]);
  });
  afterAll(async () => {
    await db.delete(catalogues).where(eq(catalogues.slug, 'games-test'));
    await db.delete(sourceRecords).where(and(eq(sourceRecords.source, catalogueSource), eq(sourceRecords.externalId, 'Q992000002')));
    await db.delete(games).where(inArray(games.id, testGameIds));
    await close();
  });

  describe('gameNamedAs', () => {
    it('should lead a former address to its game, in its own language only', async () => {
      const [, firstId] = testGameIds;
      await db.insert(gameSlugs).values({ locale: 'fr', slug: 'ancienne-adresse-du-test', gameId: firstId! });

      expect(await gameNamedAs(db, 'fr', 'ancienne-adresse-du-test')).toBe('premier-du-test');
      expect(await gameNamedAs(db, 'en', 'ancienne-adresse-du-test')).toBeUndefined();
      expect(await gameNamedAs(db, 'fr', 'adresse-inconnue-du-test')).toBeUndefined();
    });
  });

  describe('listTopGames', () => {
    it('returns only the requested number of games, with the localized title and slug', async () => {
      const top = (await listTopGames(db, 'fr', 2)).items;
      expect(top).toHaveLength(2);
      expect([top[0]!.slug, top[0]!.title]).toEqual(['premier-du-test', 'Premier du test']);
    });

    it('puts games with a Ludilist summary before the others', async () => {
      const [withSummary, without] = await db
        .insert(games)
        .values([{ name: 'Zz Order Test With Summary' }, { name: 'Aa Order Test Without Summary' }])
        .returning({ id: games.id });
      testGameIds.push(withSummary!.id, without!.id);
      await db.insert(gameTranslations).values([
        { gameId: withSummary!.id, locale: 'fr', slug: 'zz-order-test-with-summary', summary: 'Résumé.' },
        { gameId: withSummary!.id, locale: 'en', slug: 'zz-order-test-with-summary', summary: 'Summary.' },
        { gameId: without!.id, locale: 'fr', slug: 'aa-order-test-without-summary' },
        { gameId: without!.id, locale: 'en', slug: 'aa-order-test-without-summary' },
      ]);

      const slugs = (await listTopGames(db, 'fr', 100_000)).items.map((g) => g.slug);

      expect(slugs.indexOf('zz-order-test-with-summary')).toBeLessThan(slugs.indexOf('aa-order-test-without-summary'));
    });

    it('then puts complete game pages first, the best-known ones (most Wikipedia articles) first', async () => {
      const complete = { yearPublished: 2010, minPlayers: 2 };
      const [known, obscure, unknown, incomplete] = await db
        .insert(games)
        .values([
          { name: 'Zz Notability Test Known', notability: 40, ...complete },
          { name: 'Aa Notability Test Obscure', notability: 1, ...complete },
          { name: 'Aa Notability Test Unknown', ...complete },
          { name: 'Aa Notability Test Famous Without Year', notability: 99, minPlayers: 2 },
        ])
        .returning({ id: games.id });
      testGameIds.push(known!.id, obscure!.id, unknown!.id, incomplete!.id);
      await db
        .insert(gameTranslations)
        .values(
          [known!, obscure!, unknown!, incomplete!].flatMap(({ id }, i) =>
            (['fr', 'en'] as const).map((locale) => ({ gameId: id, locale, slug: `notability-test-${i}` })),
          ),
        );

      const slugs = (await listTopGames(db, 'fr', 100_000)).items.map((g) => g.slug);

      expect(slugs.filter((s) => s.startsWith('notability-test-'))).toEqual([
        'notability-test-0',
        'notability-test-1',
        'notability-test-2',
        'notability-test-3',
      ]);
    });

    it('falls back to the main name in a language without translated title', async () => {
      const [first] = (await listTopGames(db, 'en', 1)).items;
      expect(first).toMatchObject({ slug: 'top-test-first', title: 'Top Test First' });
    });

    it('should read the home page games in a single query', async () => {
      expect(await counter.queriesOf((counted) => listTopGames(counted, 'fr', 12))).toBe(1);
    });
  });

  describe('getGame', () => {
    const credited = { people: [] as number[], publishers: [] as number[], terms: [] as number[] };

    beforeAll(async () => {
      const gameId = testGameIds[1]!;
      const [zed, ada, artist] = await db
        .insert(people)
        .values([
          { slug: 'qzw-zed', name: 'Qzw Zed' },
          { slug: 'qzw-ada', name: 'Qzw Ada' },
          { slug: 'qzw-artist', name: 'Qzw Artist' },
        ])
        .returning({ id: people.id });
      credited.people = [zed!.id, ada!.id, artist!.id];
      await db.insert(gamePeople).values([
        { gameId, personId: zed!.id, role: 'designer' },
        { gameId, personId: ada!.id, role: 'designer' },
        { gameId, personId: artist!.id, role: 'artist' },
      ]);
      const [press, books] = await db
        .insert(publishers)
        .values([
          { slug: 'qzw-press', name: 'Qzw Press' },
          { slug: 'qzw-books', name: 'Qzw Books' },
        ])
        .returning({ id: publishers.id });
      credited.publishers = [press!.id, books!.id];
      await db.insert(gamePublishers).values([
        { gameId, publisherId: press!.id },
        { gameId, publisherId: books!.id },
      ]);
      const [cards, dice, prize] = await db
        .insert(terms)
        .values([
          { kind: 'category', slug: 'qzw-card-game', name: 'Qzw Card Game' },
          { kind: 'mechanic', slug: 'qzw-dice', name: 'Qzw Dice' },
          { kind: 'award', slug: 'qzw-prize', name: 'Qzw Prize' },
        ])
        .returning({ id: terms.id });
      credited.terms = [cards!.id, dice!.id, prize!.id];
      await db.insert(termTranslations).values({ termId: cards!.id, locale: 'fr', name: 'Qzw Jeu de cartes' });
      await db.insert(gameTerms).values(credited.terms.map((termId) => ({ gameId, termId })));
      await db.insert(contentLinks).values([
        {
          gameId,
          locale: 'en',
          kind: 'review',
          title: 'English review',
          url: 'https://example.com/en',
          sourceName: 'Example',
          publishedAt: new Date('2024-05-06T07:08:09Z'),
        },
        { gameId, locale: 'fr', kind: 'video', title: 'Vidéo', url: 'https://example.com/fr', sourceName: 'Exemple' },
      ]);
    });
    afterAll(async () => {
      await db.delete(people).where(inArray(people.id, credited.people));
      await db.delete(publishers).where(inArray(publishers.id, credited.publishers));
      await db.delete(terms).where(inArray(terms.id, credited.terms));
    });

    it('should return its designers, artists and publishers, sorted by name', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game).toMatchObject({
        designers: [
          { name: 'Qzw Ada', slug: 'qzw-ada' },
          { name: 'Qzw Zed', slug: 'qzw-zed' },
        ],
        artists: ['Qzw Artist'],
        publishers: [
          { name: 'Qzw Books', slug: 'qzw-books' },
          { name: 'Qzw Press', slug: 'qzw-press' },
        ],
      });
    });

    it("should give BGG's rating, votes and rank with the game's BGG page, and none without a BGG rating", async () => {
      await db
        .insert(gameRatings)
        .values({ gameId: testGameIds[1]!, source: 'bgg', rank: 42, average: 7.61, bayesAverage: 7.4, usersRated: 6062, weight: 3.1 });
      expect((await getGame(db, 'fr', 'premier-du-test'))?.bggRating).toEqual({
        rank: 42,
        average: 7.61,
        usersRated: 6062,
        url: `https://boardgamegeek.com/boardgame/${FIRST_TEST_ID + 2}`,
      });
      expect((await getGame(db, 'fr', 'top-test-second'))?.bggRating).toBeNull();
    });

    it('should name its categories, mechanics and awards in the reader language when translated', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game).toMatchObject({ categories: ['Qzw Jeu de cartes'], mechanics: ['Qzw Dice'], awards: ['Qzw Prize'] });
    });

    it('should return its linked content in the reader language first, with dates as dates', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game?.content.map((c) => [c.title, c.publishedAt])).toEqual([
        ['Vidéo', null],
        ['English review', new Date('2024-05-06T07:08:09Z')],
      ]);
    });

    it('should read the whole game page in a single query', async () => {
      expect(await counter.queriesOf((counted) => getGame(counted, 'fr', 'premier-du-test'))).toBe(1);
    });

    it('finds a game by its slug in the requested language and returns its slug in every language', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game).toMatchObject({ title: 'Premier du test', slugs: { fr: 'premier-du-test', en: 'top-test-first' } });
    });

    it('lists the sources its values come from, with the fields each supplied and a link to each public one', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game?.sources).toEqual([
        { source: 'ludilist', name: 'Ludilist', url: null, fields: ['designers'] },
        { source: 'wikidata', name: 'Wikidata', url: 'https://www.wikidata.org/wiki/Q992000002', fields: ['players', 'yearPublished'] },
        {
          source: catalogueSource,
          name: cataloguePublisher.name,
          url: 'https://www.editions-exemple.example/jeu/premier-du-test',
          fields: ['minAge'],
          receivedAt: cataloguePublisher.receivedAt,
          gameUrl: 'https://www.editions-exemple.example/jeu/premier-du-test',
        },
      ]);
    });

    it("should cite a publisher's website for its images, with the day it was read", async () => {
      const gameId = testGameIds[1]!;
      const site = { source: 'site-games-test' as const, externalId: '992000002' };
      const url = 'https://www.editions-exemple.example/jeu/premier-du-test';
      const [before] = await db.select({ provenance: games.provenance }).from(games).where(eq(games.id, gameId));
      const image = {
        tag: 'box-3d' as const,
        url: 'https://images.example/a.webp',
        mediumUrl: 'https://images.example/a-640.webp',
        thumbnailUrl: 'https://images.example/a-thumb.webp',
        width: 1200,
        height: 900,
      };
      await db.insert(gameIdentifiers).values({ gameId, ...site });
      await db.insert(sourceRecords).values({ ...site, payload: { url, publisherSite: { name: 'Éditions Exemple', readAt: '2026-12-15' } } as SourceGame });
      await db
        .update(games)
        .set({ images: [image], provenance: { ...before!.provenance, image: site.source } })
        .where(eq(games.id, gameId));
      try {
        const game = await getGame(db, 'fr', 'premier-du-test');
        expect(game?.images).toEqual([image]);
        expect(game?.sources.find((s) => s.source === site.source)).toEqual({
          source: site.source,
          name: 'Éditions Exemple',
          url,
          fields: ['image'],
          receivedAt: '2026-12-15',
          gameUrl: url,
        });
      } finally {
        await db.update(games).set({ images: [], provenance: before!.provenance }).where(eq(games.id, gameId));
        await db.delete(gameIdentifiers).where(eq(gameIdentifiers.source, site.source));
        await db.delete(sourceRecords).where(eq(sourceRecords.source, site.source));
      }
    });

    it('should list an edition without a barcode, after an edition with one released the same day', async () => {
      const gameId = testGameIds[1]!;
      await db.insert(gameEditions).values([
        { gameId, editionKey: 'premier-mini', ean: null, source: 'catalogue-exemple', title: 'PREMIER mini', released: '2022-01-15' },
        { gameId, editionKey: '0992000000031', ean: '0992000000031', source: 'catalogue-exemple', title: 'PREMIER', released: '2022-01-15' },
      ]);
      try {
        const game = await getGame(db, 'fr', 'premier-du-test');
        expect(game?.editions.map(({ editionKey, ean }) => ({ editionKey, ean }))).toEqual([
          { editionKey: '0992000000031', ean: '0992000000031' },
          { editionKey: 'premier-mini', ean: null },
        ]);
      } finally {
        await db.delete(gameEditions).where(eq(gameEditions.gameId, gameId));
      }
    });

    it('should return its editions, newest first, with their languages, format, box, contents and images', async () => {
      const gameId = testGameIds[1]!;
      const front = {
        tag: 'box-front' as const,
        url: 'https://images.example/f.webp',
        mediumUrl: 'https://images.example/f-640.webp',
        thumbnailUrl: 'https://images.example/f-t.webp',
        width: 1200,
        height: 900,
      };
      await db.insert(gameEditions).values([
        {
          gameId,
          editionKey: '0992000000017',
          ean: '0992000000017',
          source: 'catalogue-exemple',
          title: 'PREMIER',
          languages: ['fr'],
          released: '2020-05-01',
          boxHeight: 260,
          boxLength: 185,
          boxDepth: 60,
          contents: ['66 cartes', 'règle du jeu'],
          images: [front],
        },
        {
          gameId,
          editionKey: '0992000000024',
          ean: '0992000000024',
          source: 'catalogue-exemple',
          title: 'PREMIER German version',
          publisher: 'Éditions Exemple',
          languages: ['de'],
          format: 'mini',
          released: '2022-01-15',
        },
      ]);
      try {
        const game = await getGame(db, 'fr', 'premier-du-test');
        expect(game?.editions).toEqual([
          {
            ean: '0992000000024',
            editionKey: '0992000000024',
            title: 'PREMIER German version',
            publisher: 'Éditions Exemple',
            languages: ['de'],
            format: 'mini',
            released: '2022-01-15',
            box: null,
            contents: [],
            images: [],
          },
          {
            ean: '0992000000017',
            editionKey: '0992000000017',
            title: 'PREMIER',
            publisher: null,
            languages: ['fr'],
            format: null,
            released: '2020-05-01',
            box: [260, 185, 60],
            contents: ['66 cartes', 'règle du jeu'],
            images: [front],
          },
        ]);
        expect(await counter.queriesOf((counted) => getGame(counted, 'fr', 'premier-du-test'))).toBe(1);
      } finally {
        await db.delete(gameEditions).where(eq(gameEditions.gameId, gameId));
      }
    });

    it("should return the barcodes of the game's editions, in order", async () => {
      expect((await getGame(db, 'fr', 'premier-du-test'))?.eans).toEqual(['0992000000017', '0992000000024']);
    });

    it('does not find a game by the slug of another language', async () => {
      expect(await getGame(db, 'fr', 'top-test-first')).toBeUndefined();
    });
  });

  describe('listGames', () => {
    // Every game here carries the made-up word "Qzx" in its name, so a search for it sees only them.
    const fixtures = [
      { name: 'Qzx Duo', title: 'Qzx Duo', minPlayers: 2, maxPlayers: 2, minPlaytime: 20, maxPlaytime: 30, minAge: 8, yearPublished: 2001 },
      { name: 'Qzx Party', title: 'Qzx Fête', minPlayers: 4, maxPlayers: 12, minPlaytime: 15, maxPlaytime: null, minAge: 10, yearPublished: 2015 },
      { name: 'Qzx Epic', title: 'Épopée Qzx', minPlayers: 1, maxPlayers: 4, minPlaytime: 120, maxPlaytime: 240, minAge: 14, yearPublished: 2020 },
      { name: 'Qzx Unknown', title: null, minPlayers: null, maxPlayers: null, minPlaytime: null, maxPlaytime: null, minAge: null, yearPublished: null },
    ];
    const titles = async (filters: Filters, locale: 'fr' | 'en' = 'fr') => (await listGames(db, locale, 1, { q: 'qzx', ...filters })).items.map((g) => g.title);

    beforeAll(async () => {
      const rows = await db
        .insert(games)
        .values(fixtures.map(({ title: _, ...game }) => game))
        .returning({ id: games.id });
      testGameIds.push(...rows.map((r) => r.id));
      await db.insert(gameTranslations).values(
        rows.flatMap((r, i) => [
          { gameId: r.id, locale: 'fr', slug: `qzx-fr-${i}`, title: fixtures[i]!.title },
          { gameId: r.id, locale: 'en', slug: `qzx-en-${i}` },
        ]),
      );
    });

    it('finds games by part of their name, whatever the case and accents', async () => {
      expect(await titles({ q: 'EPOPEE' })).toEqual(['Épopée Qzx']);
      expect(await titles({ q: 'fete' })).toEqual(['Qzx Fête']);
    });

    it('also finds a game by its original name', async () => {
      expect(await titles({ q: 'qzx party' })).toEqual(['Qzx Fête']);
    });

    it('puts the titles that start with the search first', async () => {
      expect((await titles({ q: 'qzx' })).at(-1)).toBe('Épopée Qzx');
    });

    it('should find a game by the barcode of one of its editions, typed with spaces or without its leading zero', async () => {
      const byEan = async (q: string) => (await listGames(db, 'fr', 1, { q })).items.map((g) => g.title);
      expect(await byEan('0992000000017')).toEqual(['Premier du test']);
      expect(await byEan('992000000024')).toEqual(['Premier du test']);
      expect(await byEan('0 992000 000017')).toEqual(['Premier du test']);
      expect(await byEan('0992000000031')).toEqual([]);
    });

    it('treats % and _ in a search as plain characters', async () => {
      expect(await titles({ q: 'qzx_%' })).toEqual([]);
    });

    it('counts the matching games only', async () => {
      const result = await listGames(db, 'fr', 1, { q: 'qzx', age: 10 });
      expect(result.total).toBe(2);
    });

    it('should count no game past the last page', async () => {
      expect(await listGames(db, 'fr', 2, { q: 'qzx' })).toMatchObject({ items: [], total: 0 });
    });

    it('should read a page of games and its total in a single query', async () => {
      expect(await counter.queriesOf((counted) => listGames(counted, 'fr', 1, { q: 'qzx', age: 10 }))).toBe(1);
    });

    it('keeps the games playable at the chosen player count', async () => {
      expect((await titles({ players: 2 })).sort()).toEqual(['Qzx Duo', 'Épopée Qzx']);
      expect(await titles({ players: 5 })).toEqual(['Qzx Fête']);
    });

    it('reads the last player box as that many or more', async () => {
      expect(await titles({ players: 8 })).toEqual(['Qzx Fête']);
    });

    it('keeps the games that last at most the chosen time, by their longest duration', async () => {
      expect((await titles({ time: 30 })).sort()).toEqual(['Qzx Duo', 'Qzx Fête']);
      expect(await titles({ time: 120 })).not.toContain('Épopée Qzx');
    });

    it('keeps the games that suit a child of the chosen age', async () => {
      expect(await titles({ age: 8 })).toEqual(['Qzx Duo']);
    });

    it('keeps the games published between the chosen years', async () => {
      expect(await titles({ from: 2010 })).toHaveLength(2);
      expect(await titles({ from: 2010, to: 2016 })).toEqual(['Qzx Fête']);
    });

    it('leaves out a game whose filtered value is unknown', async () => {
      expect(await titles({})).toContain('Qzx Unknown');
      for (const filters of [{ players: 1 }, { time: 180 }, { age: 18 }, { from: 1000 }]) {
        expect(await titles(filters)).not.toContain('Qzx Unknown');
      }
    });
  });

  describe('listGameSlugs', () => {
    it('returns the slug of every language for each game', async () => {
      const rows = await listGameSlugs(db, 10_000, 0);
      expect(rows.map((r) => r.slugs)).toContainEqual({ fr: 'premier-du-test', en: 'top-test-first' });
    });

    it('leaves out games too thin to be indexed (no year or player count)', async () => {
      const rows = await listGameSlugs(db, 10_000, 0);
      expect(rows.map((r) => r.slugs.fr)).not.toContain('top-test-second');
    });

    it('should date each game by its last change, not by the last reading of its sources', async () => {
      const [first] = await db.select({ id: gameTranslations.gameId }).from(gameTranslations).where(eq(gameTranslations.slug, 'premier-du-test'));
      await db
        .update(games)
        .set({ changedAt: new Date('2020-03-04'), updatedAt: new Date() })
        .where(eq(games.id, first!.id));

      const rows = await listGameSlugs(db, 10_000, 0);
      expect(
        rows
          .find((r) => r.slugs.fr === 'premier-du-test')
          ?.changedAt.toISOString()
          .slice(0, 10),
      ).toBe('2020-03-04');
    });
  });

  describe('changedAt', () => {
    const record: SourceGame = {
      source: 'ludilist',
      externalId: `test-${FIRST_TEST_ID + 50}`,
      name: 'Changed At Test A',
      titles: {},
      yearPublished: null,
      minPlayers: null,
      maxPlayers: null,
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
    };
    const onlyThese: Filters = { q: 'Changed At Test' };
    let aId: number;
    let bId: number;

    beforeAll(async () => {
      const [a, b] = await db
        .insert(games)
        .values([
          { name: 'Changed At Test A', changedAt: new Date('2026-01-02') },
          { name: 'Changed At Test B', changedAt: new Date('2026-03-04') },
        ])
        .returning({ id: games.id });
      [aId, bId] = [a!.id, b!.id];
      testGameIds.push(aId, bId);
      await db.insert(gameTranslations).values([
        { gameId: aId, locale: 'fr', slug: 'changed-at-test-a' },
        { gameId: aId, locale: 'en', slug: 'changed-at-test-a' },
        { gameId: bId, locale: 'fr', slug: 'changed-at-test-b' },
        { gameId: bId, locale: 'en', slug: 'changed-at-test-b' },
      ]);
    });

    it("a game page shows the game's own change date", async () => {
      expect((await getGame(db, 'fr', 'changed-at-test-a'))?.changedAt).toEqual(new Date('2026-01-02'));
    });

    it('a new fetch of the sources changes no page date', async () => {
      await db.insert(sourceRecords).values({ source: record.source, externalId: record.externalId, payload: record, fetchedAt: new Date('2000-01-01') });
      try {
        const read = async () => [
          (await getGame(db, 'fr', 'changed-at-test-a'))?.changedAt,
          (await listGames(db, 'fr', 1, onlyThese)).changedAt,
          (await listTopGames(db, 'fr', 12)).changedAt,
        ];
        const before = await read();
        await db
          .update(sourceRecords)
          .set({ fetchedAt: new Date() })
          .where(and(eq(sourceRecords.source, record.source), eq(sourceRecords.externalId, record.externalId)));
        expect(await read()).toEqual(before);
      } finally {
        await db.delete(sourceRecords).where(and(eq(sourceRecords.source, record.source), eq(sourceRecords.externalId, record.externalId)));
      }
    });

    it('a list shows the latest change of the games it shows', async () => {
      expect((await listGames(db, 'fr', 1, onlyThese)).changedAt).toEqual(new Date('2026-03-04'));
    });

    it('a list without games has no date', async () => {
      expect((await listGames(db, 'fr', 1, { q: 'Changed At Test Nothing Like It' })).changedAt).toBeNull();
    });
  });

  describe('expansions', () => {
    let expansionId: number;

    beforeAll(async () => {
      const [expansion] = await db
        .insert(games)
        .values({ name: 'Top Test Expansion', minPlayers: 2, maxPlayers: 5, baseGameId: testGameIds[1]! })
        .returning({ id: games.id });
      expansionId = expansion!.id;
      await db.insert(gameTranslations).values([
        { gameId: expansionId, locale: 'fr', slug: 'premier-du-test-extension', title: 'Premier du test : l’extension' },
        { gameId: expansionId, locale: 'en', slug: 'top-test-expansion' },
      ]);
    });
    afterAll(async () => {
      await db.delete(games).where(eq(games.id, expansionId));
    });

    it('should list the expansions of a game on its page, with their title in the reader language', async () => {
      const game = await getGame(db, 'fr', 'premier-du-test');
      expect(game?.baseGame).toBeNull();
      expect(game?.expansions).toEqual([
        expect.objectContaining({ slug: 'premier-du-test-extension', title: 'Premier du test : l’extension', minPlayers: 2, maxPlayers: 5, isExpansion: true }),
      ]);
    });

    it("should link an expansion's page to its base game, still in a single query", async () => {
      const expansion = await getGame(db, 'fr', 'premier-du-test-extension');
      expect(expansion?.baseGame).toMatchObject({ slug: 'premier-du-test', title: 'Premier du test' });
      expect(expansion?.expansions).toEqual([]);
      expect(await counter.queriesOf((counted) => getGame(counted, 'fr', 'premier-du-test-extension'))).toBe(1);
    });

    it('should label an expansion in the game lists, and only it', async () => {
      const { items } = await listGames(db, 'fr', 1, { q: 'premier du test' });
      expect(items.map((g) => [g.slug, g.isExpansion])).toEqual([
        ['premier-du-test', false],
        ['premier-du-test-extension', true],
      ]);
    });

    it('should index an expansion without a year, its base game giving the context', async () => {
      const rows = await listGameSlugs(db, 10_000, 0);
      expect(rows.map((r) => r.slugs.fr)).toContain('premier-du-test-extension');
    });
  });

  describe('series', () => {
    let ids: number[];
    const cardOf = (slug: string) => expect.objectContaining({ slug, isExpansion: false, isSeries: false });

    beforeAll(async () => {
      const [series] = await db.insert(games).values({ name: 'Set Test', yearPublished: 2018 }).returning({ id: games.id });
      const seriesId = series!.id;
      const boxes = await db
        .insert(games)
        .values([
          { name: 'Set Test Zebras', yearPublished: 2019, seriesId },
          { name: 'Set Test Myths', yearPublished: 2020, seriesId },
          { name: 'Set Test Tales', yearPublished: 2019, seriesId },
        ])
        .returning({ id: games.id });
      ids = [seriesId, ...boxes.map((b) => b.id)];
      await db.insert(gameTranslations).values(
        (['set-test', 'set-test-zebras', 'set-test-myths', 'set-test-tales'] as const).flatMap((slug, i) => [
          { gameId: ids[i]!, locale: 'fr', slug, title: i === 0 ? 'Série du test' : null },
          { gameId: ids[i]!, locale: 'en', slug },
        ]),
      );
    });
    afterAll(async () => {
      await db.delete(games).where(inArray(games.id, ids));
    });

    it('should list the boxes of a series on its page, oldest first, then by title', async () => {
      const game = await getGame(db, 'fr', 'set-test');
      expect(game?.series).toBeNull();
      expect(game?.boxes).toEqual([cardOf('set-test-tales'), cardOf('set-test-zebras'), cardOf('set-test-myths')]);
      expect(game?.expansions).toEqual([]);
    });

    it("should lead a box to its series, under the series' title in the reader's language, still in a single query", async () => {
      const inFrench = await getGame(db, 'fr', 'set-test-myths');
      expect(inFrench?.series).toMatchObject({ slug: 'set-test', title: 'Série du test' });
      expect(inFrench?.boxes).toEqual([]);
      expect((await getGame(db, 'en', 'set-test-myths'))?.series).toMatchObject({ slug: 'set-test', title: 'Set Test' });
      expect(await counter.queriesOf((counted) => getGame(counted, 'fr', 'set-test-myths'))).toBe(1);
    });

    it('should label a series in the game lists, and only it, its boxes staying listed', async () => {
      const { items } = await listGames(db, 'en', 1, { q: 'set test' });
      expect(Object.fromEntries(items.map((g) => [g.slug, g.isSeries]))).toEqual({
        'set-test': true,
        'set-test-zebras': false,
        'set-test-myths': false,
        'set-test-tales': false,
      });
    });
  });
});
