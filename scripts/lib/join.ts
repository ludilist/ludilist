import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import type { SourceName } from '../../src/lib/sources';
import { log } from './log';
import { mergeGame } from './upsert';

const { contentLinks, gameIdentifiers, games, gameSlugs, gameTranslations, sourceRecords } = schema;
type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A game, named by one of its ids. */
export type GameRef = [SourceName, string];
/** Pages a person found to be about one game: the one kept, and those that join it. */
export type GameJoin = { keep: GameRef; join: GameRef[] };
/** Counts of the `join` ids: `waiting` for a game the site does not have, `refused` for a game and its own expansion. */
export type JoinResult = { joined: number; already: number; waiting: number; refused: number };

/**
 * Joins the pages of one game: the kept game takes the records, expansions, links and addresses of the others, whose
 * rows are deleted. Run again, it changes nothing. This alone may give a game two ids of one source.
 */
export async function joinGames(db: Db, joins: GameJoin[]): Promise<JoinResult> {
  const result: JoinResult = { joined: 0, already: 0, waiting: 0, refused: 0 };
  for (const { keep, join } of joins) {
    for (const ref of join) {
      const outcome = await db.transaction((tx) => joinOne(tx, keep, ref));
      result[outcome]++;
      if (outcome === 'waiting' || outcome === 'refused') log.warn({ keep, join: ref }, `Games not joined: ${outcome}`);
    }
  }
  return result;
}

async function joinOne(tx: Tx, keep: GameRef, join: GameRef): Promise<keyof JoinResult> {
  const kept = await gameOf(tx, keep);
  const other = await gameOf(tx, join);
  if (!kept || !other) return 'waiting';
  if (kept.id === other.id) return 'already';
  if (kept.baseGameId === other.id || other.baseGameId === kept.id) return 'refused';

  await moveSummaries(tx, kept.id, other.id);
  await tx.update(gameIdentifiers).set({ gameId: kept.id, joined: true }).where(eq(gameIdentifiers.gameId, other.id));
  await tx.update(games).set({ baseGameId: kept.id }).where(eq(games.baseGameId, other.id));
  const keptUrls = tx.select({ url: contentLinks.url }).from(contentLinks).where(eq(contentLinks.gameId, kept.id));
  await tx
    .update(contentLinks)
    .set({ gameId: kept.id })
    .where(and(eq(contentLinks.gameId, other.id), notInArray(contentLinks.url, keptUrls)));

  await tx.update(gameSlugs).set({ gameId: kept.id }).where(eq(gameSlugs.gameId, other.id));
  const addresses = await tx
    .select({ locale: gameTranslations.locale, slug: gameTranslations.slug })
    .from(gameTranslations)
    .where(eq(gameTranslations.gameId, other.id));
  if (addresses.length > 0) await tx.insert(gameSlugs).values(addresses.map((a) => ({ ...a, gameId: kept.id })));

  await tx.delete(games).where(eq(games.id, other.id));
  await mergeGame(tx, kept.id);
  // Its page gains the other's expansions and links, which the merge does not see.
  await tx.update(games).set({ changedAt: new Date() }).where(eq(games.id, kept.id));
  return 'joined';
}

async function gameOf(tx: Tx, [source, externalId]: GameRef) {
  const [game] = await tx
    .select({ id: games.id, baseGameId: games.baseGameId })
    .from(gameIdentifiers)
    .innerJoin(games, eq(games.id, gameIdentifiers.gameId))
    .where(and(eq(gameIdentifiers.source, source), eq(gameIdentifiers.externalId, externalId)));
  return game;
}

/** One Ludilist record per game: the kept game's own, else the other's, which brings its summaries. */
async function moveSummaries(tx: Tx, keptId: number, otherId: number) {
  const written = await tx
    .select({ gameId: gameIdentifiers.gameId, externalId: gameIdentifiers.externalId })
    .from(gameIdentifiers)
    .where(and(eq(gameIdentifiers.source, 'ludilist'), inArray(gameIdentifiers.gameId, [keptId, otherId])));
  if (written.some((r) => r.gameId === keptId)) {
    for (const { externalId } of written.filter((r) => r.gameId === otherId)) {
      await tx.delete(gameIdentifiers).where(and(eq(gameIdentifiers.source, 'ludilist'), eq(gameIdentifiers.externalId, externalId)));
      await tx.delete(sourceRecords).where(and(eq(sourceRecords.source, 'ludilist'), eq(sourceRecords.externalId, externalId)));
    }
    return;
  }
  await tx
    .update(gameTranslations)
    .set({ summary: sql`(select o.summary from ${gameTranslations} o where o.game_id = ${otherId} and o.locale = ${gameTranslations}.locale)` })
    .where(and(eq(gameTranslations.gameId, keptId), isNull(gameTranslations.summary)));
}
