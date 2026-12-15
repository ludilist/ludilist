import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import { slugify } from '../../src/lib/format';
import type { SourceGame } from '../../src/lib/sources';

const { gameIdentifiers, games, gameTranslations } = schema;
type Db = NodePgDatabase<typeof schema>;

type Known = { name: string; titles: (string | null)[]; yearPublished: number | null; wikidataIds: string[] };
type Candidate = Pick<SourceGame, 'externalId' | 'name' | 'titles' | 'yearPublished'>;

/** Games by each of their names, to recognize a game that a new record, without any id in common, may be about. */
export class Namesakes {
  readonly #byName = new Map<string, Known[]>();

  constructor(known: Known[]) {
    for (const game of known) this.#add(game);
  }

  #add(game: Known) {
    const names = new Set([game.name, ...game.titles].flatMap((n) => (n ? [slugify(n)] : [])));
    for (const name of names) if (name) this.#byName.set(name, [...(this.#byName.get(name) ?? []), game]);
  }

  /** Whether another game has one of these names, unless both years are known and differ. */
  has(candidate: Candidate): boolean {
    return [candidate.name, ...Object.values(candidate.titles)].some((name) =>
      this.#byName
        .get(slugify(name))
        ?.some(
          (g) =>
            !g.wikidataIds.includes(candidate.externalId) &&
            (g.yearPublished === null || candidate.yearPublished === null || g.yearPublished === candidate.yearPublished),
        ),
    );
  }

  add(game: Candidate) {
    this.#add({ name: game.name, titles: Object.values(game.titles), yearPublished: game.yearPublished, wikidataIds: [game.externalId] });
  }
}

/** Every game in the database, under its name and its titles. */
export async function loadNamesakes(db: Db): Promise<Namesakes> {
  const [rows, titles, ids] = await Promise.all([
    db.select({ id: games.id, name: games.name, yearPublished: games.yearPublished }).from(games),
    db.select({ gameId: gameTranslations.gameId, title: gameTranslations.title }).from(gameTranslations),
    db.select().from(gameIdentifiers).where(eq(gameIdentifiers.source, 'wikidata')),
  ]);
  const titlesOf = Map.groupBy(titles, (t) => t.gameId);
  // A game has several Wikidata items when another of its pages was joined to it.
  const wikidataIdsOf = Map.groupBy(ids, (i) => i.gameId);
  return new Namesakes(
    rows.map((g) => ({
      name: g.name,
      titles: (titlesOf.get(g.id) ?? []).map((t) => t.title),
      yearPublished: g.yearPublished,
      wikidataIds: (wikidataIdsOf.get(g.id) ?? []).map((i) => i.externalId),
    })),
  );
}
