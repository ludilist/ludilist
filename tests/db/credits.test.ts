import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../../scripts/lib/db';
import { gamePeople, gamePublishers, games, gameTranslations, people, publishers } from '../../src/lib/db/schema';
import { countCreditPages, getDesigner, getPublisher, listCreditSlugs } from '../../src/lib/credits';
import { listGames } from '../../src/lib/games';
import { countingDb } from './count-queries';

// Every row here carries the made-up word "Qzy", so nothing collides with real data.
describe.skipIf(!process.env.DATABASE_URL)('credit queries (real database)', () => {
  type Conn = ReturnType<typeof openDb>;
  let db: Conn['db'];
  let close: Conn['close'];
  let counter: ReturnType<typeof countingDb>;
  const ids = { games: [] as number[], people: [] as number[], publishers: [] as number[] };

  beforeAll(async () => {
    let pool: Conn['pool'];
    ({ db, pool, close } = openDb());
    counter = countingDb(pool);
    const gameRows = await db
      .insert(games)
      .values([
        { name: 'Qzy One', yearPublished: 2005, minPlayers: 2 },
        { name: 'Qzy Two', yearPublished: 2012, minPlayers: 2 },
        { name: 'Qzy Three' },
        { name: 'Qzy Solo Game', yearPublished: 2019, minPlayers: 1 },
      ])
      .returning({ id: games.id });
    ids.games = gameRows.map((g) => g.id);
    const [one, two, three, solo] = ids.games as [number, number, number, number];
    await db
      .insert(gameTranslations)
      .values(ids.games.flatMap((gameId, i) => (['fr', 'en'] as const).map((locale) => ({ gameId, locale, slug: `qzy-${locale}-${i}` }))));

    const personRows = await db
      .insert(people)
      .values([
        { slug: 'qzy-alpha', name: 'Qzy Alpha', bggId: 993_000_001, wikidataId: 'Q993000001' },
        { slug: 'qzy-beta', name: 'Qzy Beta' },
        { slug: 'qzy-gamma', name: 'Qzy Gamma' },
        { slug: 'qzy-solo', name: 'Qzy Solo' },
      ])
      .returning({ id: people.id });
    ids.people = personRows.map((p) => p.id);
    const [alpha, beta, gamma, soloist] = ids.people as [number, number, number, number];
    await db.insert(gamePeople).values([
      { gameId: one, personId: alpha, role: 'designer' },
      { gameId: two, personId: alpha, role: 'designer' },
      { gameId: three, personId: alpha, role: 'designer' },
      { gameId: two, personId: beta, role: 'designer' },
      { gameId: solo, personId: alpha, role: 'artist' },
      { gameId: one, personId: gamma, role: 'artist' },
      { gameId: solo, personId: soloist, role: 'designer' },
    ]);

    const publisherRows = await db
      .insert(publishers)
      .values([
        { slug: 'qzy-press', name: 'Qzy Press', bggId: 993_000_002 },
        { slug: 'qzy-tiny', name: 'Qzy Tiny' },
      ])
      .returning({ id: publishers.id });
    ids.publishers = publisherRows.map((p) => p.id);
    const [press, tiny] = ids.publishers as [number, number];
    await db.insert(gamePublishers).values([
      { gameId: one, publisherId: press },
      { gameId: two, publisherId: press },
      { gameId: solo, publisherId: tiny },
    ]);
  });

  afterAll(async () => {
    await db.delete(games).where(inArray(games.id, ids.games));
    await db.delete(people).where(inArray(people.id, ids.people));
    await db.delete(publishers).where(inArray(publishers.id, ids.publishers));
    await close();
  });

  describe('page dates', () => {
    beforeAll(async () => {
      const [one, two, three] = ids.games as [number, number, number];
      await db.update(games).set({ changedAt: new Date('2026-01-02') }).where(eq(games.id, one));
      await db.update(games).set({ changedAt: new Date('2026-03-04') }).where(eq(games.id, two));
      await db.update(games).set({ changedAt: new Date('2025-05-06') }).where(eq(games.id, three));
    });

    it('a designer page shows the latest change of its games', async () => {
      expect((await getDesigner(db, 'qzy-alpha'))?.changedAt).toEqual(new Date('2026-03-04'));
    });

    it('a publisher page shows the latest change of its games', async () => {
      expect((await getPublisher(db, 'qzy-press'))?.changedAt).toEqual(new Date('2026-03-04'));
    });
  });

  describe('getDesigner', () => {
    it('sums up the games a person designed: count and years', async () => {
      expect(await getDesigner(db, 'qzy-alpha')).toMatchObject({
        slug: 'qzy-alpha',
        name: 'Qzy Alpha',
        total: 3,
        firstYear: 2005,
        lastYear: 2012,
        artistTotal: 1,
      });
    });

    it('should give the Wikidata item of a designer who has one, and null otherwise', async () => {
      expect((await getDesigner(db, 'qzy-alpha'))?.wikidataId).toBe('Q993000001');
      expect((await getDesigner(db, 'qzy-solo'))?.wikidataId).toBeNull();
    });

    it('lists the people they designed games with', async () => {
      expect((await getDesigner(db, 'qzy-alpha'))?.related).toEqual([{ slug: 'qzy-beta', name: 'Qzy Beta', games: 1 }]);
    });

    it('is offered to search engines from two publishable games', async () => {
      expect((await getDesigner(db, 'qzy-alpha'))?.indexable).toBe(true);
      expect((await getDesigner(db, 'qzy-solo'))?.indexable).toBe(false);
    });

    it('should not count an expansion towards being offered to search engines', async () => {
      const [solo, soloist] = [ids.games[3]!, ids.people[3]!];
      const [expansion] = await db.insert(games).values({ name: 'Qzy Solo Expansion', minPlayers: 1, baseGameId: solo }).returning({ id: games.id });
      try {
        await db.insert(gamePeople).values({ gameId: expansion!.id, personId: soloist, role: 'designer' });
        expect(await getDesigner(db, 'qzy-solo')).toMatchObject({ total: 2, indexable: false });
      } finally {
        await db.delete(games).where(inArray(games.id, [expansion!.id]));
      }
    });

    it('has no page for a person who only illustrated games', async () => {
      expect(await getDesigner(db, 'qzy-gamma')).toBeUndefined();
    });

    it('has no page for an unknown slug', async () => {
      expect(await getDesigner(db, 'qzy-nobody')).toBeUndefined();
    });
  });

  describe('getPublisher', () => {
    it('sums up the games a publisher published, with the designers it published most', async () => {
      expect(await getPublisher(db, 'qzy-press')).toMatchObject({
        name: 'Qzy Press',
        total: 2,
        firstYear: 2005,
        lastYear: 2012,
        indexable: true,
        related: [
          { slug: 'qzy-alpha', name: 'Qzy Alpha', games: 2 },
          { slug: 'qzy-beta', name: 'Qzy Beta', games: 1 },
        ],
      });
    });

    it('is left out of search engines with a single game', async () => {
      expect((await getPublisher(db, 'qzy-tiny'))?.indexable).toBe(false);
    });
  });

  describe('query budget', () => {
    it('should read a designer page in a single query, besides its game lists', async () => {
      expect(await counter.queriesOf((counted) => getDesigner(counted, 'qzy-alpha'))).toBe(1);
    });

    it('should read a publisher page in a single query, besides its game list', async () => {
      expect(await counter.queriesOf((counted) => getPublisher(counted, 'qzy-press'))).toBe(1);
    });
  });

  describe('listGames within a credit', () => {
    it('lists the games of a designer, an illustrator or a publisher, with the right total', async () => {
      const [alpha] = ids.people as [number];
      const [press] = ids.publishers as [number];
      const designed = await listGames(db, 'fr', 1, {}, { designer: alpha });
      expect(designed.total).toBe(3);
      expect((await listGames(db, 'fr', 1, {}, { artist: alpha })).items.map((g) => g.name)).toEqual(['Qzy Solo Game']);
      expect((await listGames(db, 'fr', 1, {}, { publisher: press })).items.map((g) => g.name).sort()).toEqual(['Qzy One', 'Qzy Two']);
    });
  });

  describe('listCreditSlugs', () => {
    it('returns the designers and publishers worth a sitemap entry, designers first', async () => {
      const rows = (await listCreditSlugs(db, 100_000, 0)).filter((r) => r.slug.startsWith('qzy-'));
      expect(rows).toEqual([
        { kind: 'designer', slug: 'qzy-alpha' },
        { kind: 'publisher', slug: 'qzy-press' },
      ]);
    });

    it('counts the same pages as it lists', async () => {
      expect(await countCreditPages(db)).toBe((await listCreditSlugs(db, 100_000, 0)).length);
    });
  });
});
