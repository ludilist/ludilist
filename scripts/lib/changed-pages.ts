import { gte, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';

const { gamePeople, gamePublishers, games } = schema;
type Db = NodePgDatabase<typeof schema>;

/** The games on the site before a data load, to tell afterwards which ones it changed or deleted. */
export type Snapshot = { at: string; gameIds: number[] };

/** Change dates come from the clock of the machine or of the database: the margin covers the gap between them. */
const CLOCK_MARGIN_MS = 5 * 60_000;

export async function takeSnapshot(db: Db): Promise<Snapshot> {
  const at = new Date(Date.now() - CLOCK_MARGIN_MS).toISOString();
  return { at, gameIds: (await db.select({ id: games.id }).from(games)).map((g) => g.id) };
}

/**
 * Cache tags of the pages that show a game changed, added or deleted since the snapshot (see `gamePageTags` and
 * `creditPageTags`); none when nothing changed. A page that showed a game before the change carries that game's tag;
 * a page that shows it only since then is found by its own: the base game, the series, the people, the publishers.
 */
export async function changedTags(db: Db, before: Snapshot): Promise<string[]> {
  const current = new Set((await db.select({ id: games.id }).from(games)).map((g) => g.id));
  const deleted = before.gameIds.filter((id) => !current.has(id));
  const changed = await db
    .select({ id: games.id, baseGameId: games.baseGameId, seriesId: games.seriesId })
    .from(games)
    .where(gte(games.changedAt, new Date(before.at)));
  if (changed.length === 0 && deleted.length === 0) return [];

  const changedGames = db
    .select({ id: games.id })
    .from(games)
    .where(gte(games.changedAt, new Date(before.at)));
  const persons = await db.selectDistinct({ id: gamePeople.personId }).from(gamePeople).where(inArray(gamePeople.gameId, changedGames));
  const publishers = await db.selectDistinct({ id: gamePublishers.publisherId }).from(gamePublishers).where(inArray(gamePublishers.gameId, changedGames));
  const gameIds = new Set([...changed.flatMap((g) => [g.id, g.baseGameId, g.seriesId]).filter((id) => id !== null), ...deleted]);
  return [
    'games',
    'sitemaps',
    ...[...gameIds].map((id) => `game:${id}`),
    ...persons.map((p) => `person:${p.id}`),
    ...publishers.map((p) => `publisher:${p.id}`),
  ];
}
