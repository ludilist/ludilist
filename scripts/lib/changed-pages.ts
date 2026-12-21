import { gte, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';

const { gamePeople, gamePublishers, games, publishers } = schema;
type Db = NodePgDatabase<typeof schema>;

/**
 * The games on the site before a data load, to tell afterwards which ones it changed or deleted; and a digest of each
 * publisher's Wikidata facts (`pnpm import:publishers`), which change its page without changing any game.
 */
export type Snapshot = { at: string; gameIds: number[]; publishers: Record<number, string> };

/** Change dates come from the clock of the machine or of the database: the margin covers the gap between them. */
const CLOCK_MARGIN_MS = 5 * 60_000;

export async function takeSnapshot(db: Db): Promise<Snapshot> {
  const at = new Date(Date.now() - CLOCK_MARGIN_MS).toISOString();
  return { at, gameIds: (await db.select({ id: games.id }).from(games)).map((g) => g.id), publishers: await publisherDigests(db) };
}

async function publisherDigests(db: Db): Promise<Record<number, string>> {
  const facts = sql`row(${publishers.country}, ${publishers.founded}, ${publishers.dissolved}, ${publishers.website}, ${publishers.parentId},
    ${publishers.wikipedia}, ${publishers.logoUrl}, ${publishers.logoCredit})::text`;
  const rows = await db.select({ id: publishers.id, digest: sql<string>`md5(${facts})` }).from(publishers);
  return Object.fromEntries(rows.map((r) => [r.id, r.digest]));
}

/**
 * Cache tags of the pages that show a game changed, added or deleted since the snapshot (see `gamePageTags` and
 * `creditPageTags`); none when nothing changed. A page that showed a game before the change carries that game's tag;
 * a page that shows it only since then is found by its own: the base game, the series, the people, the publishers.
 * A publisher whose Wikidata facts changed adds its own page alone.
 */
export async function changedTags(db: Db, before: Snapshot): Promise<string[]> {
  const digests = await publisherDigests(db);
  const changedPublishers = Object.entries(before.publishers)
    .filter(([id, digest]) => digests[Number(id)] !== undefined && digests[Number(id)] !== digest)
    .map(([id]) => `publisher:${id}`);
  const current = new Set((await db.select({ id: games.id }).from(games)).map((g) => g.id));
  const deleted = before.gameIds.filter((id) => !current.has(id));
  const changed = await db
    .select({ id: games.id, baseGameId: games.baseGameId, seriesId: games.seriesId })
    .from(games)
    .where(gte(games.changedAt, new Date(before.at)));
  if (changed.length === 0 && deleted.length === 0) return changedPublishers;

  const changedGames = db
    .select({ id: games.id })
    .from(games)
    .where(gte(games.changedAt, new Date(before.at)));
  const persons = await db.selectDistinct({ id: gamePeople.personId }).from(gamePeople).where(inArray(gamePeople.gameId, changedGames));
  const gamePublisherIds = await db.selectDistinct({ id: gamePublishers.publisherId }).from(gamePublishers).where(inArray(gamePublishers.gameId, changedGames));
  const gameIds = new Set([...changed.flatMap((g) => [g.id, g.baseGameId, g.seriesId]).filter((id) => id !== null), ...deleted]);
  return [
    ...new Set([
      'games',
      'sitemaps',
      ...[...gameIds].map((id) => `game:${id}`),
      ...persons.map((p) => `person:${p.id}`),
      ...gamePublisherIds.map((p) => `publisher:${p.id}`),
      ...changedPublishers,
    ]),
  ];
}
