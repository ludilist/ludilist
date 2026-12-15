import { and, asc, desc, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';

const { games, gameIdentifiers } = schema;
type Db = NodePgDatabase<typeof schema>;

/** The facts a game page shows in its record; year and players also decide whether it is indexed. */
const FACTS = {
  year: games.yearPublished,
  players: games.minPlayers,
  playtime: games.minPlaytime,
  age: games.minAge,
} as const;

export type GapField = keyof typeof FACTS;

export type Gap = { name: string; notability: number | null; bggId: string | null; wikidataId: string | null; missing: GapField[] };

const idFrom = (source: 'bgg' | 'wikidata') =>
  sql<
    string | null
  >`(select ${gameIdentifiers.externalId} from ${gameIdentifiers} where ${gameIdentifiers.gameId} = ${games.id} and ${gameIdentifiers.source} = ${source} order by ${gameIdentifiers.joined} limit 1)`;

/**
 * The `limit` best-known games (most Wikimedia pages) that miss at least one fact, with the facts they miss:
 * the next ones worth checking by hand for `ludilist-games.json` (private data).
 */
export async function listGaps(db: Db, limit: number): Promise<Gap[]> {
  const rows = await db
    .select({
      name: games.name,
      notability: games.notability,
      bggId: idFrom('bgg'),
      wikidataId: idFrom('wikidata'),
      ...FACTS,
    })
    .from(games)
    .where(and(isNotNull(games.notability), or(...Object.values(FACTS).map((column) => isNull(column)))))
    .orderBy(desc(games.notability), asc(games.name))
    .limit(limit);
  return rows.map((r) => ({
    name: r.name,
    notability: r.notability,
    bggId: r.bggId,
    wikidataId: r.wikidataId,
    missing: (Object.keys(FACTS) as GapField[]).filter((f) => r[f] == null),
  }));
}
