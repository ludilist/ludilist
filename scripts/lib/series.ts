import { eq, inArray, isNotNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import type { GameRef } from './join';
import { log } from './log';

const { gameIdentifiers, games } = schema;
type Db = NodePgDatabase<typeof schema>;

/** A game page that stands for a whole series, and the boxes of that series, each with its own page. */
export type GameSeries = { game: GameRef; boxes: GameRef[] };
/** Counts of boxes: `waiting` when the box or its series is not on the site, `refused` when the series cannot be one. */
export type SeriesResult = { tied: number; untied: number; unchanged: number; waiting: number; refused: number };

/**
 * Ties each box to its series and unties the boxes no longer listed. Run again, it changes nothing. A series is never
 * an expansion, nor a box of another series.
 */
export async function tieSeries(db: Db, series: GameSeries[]): Promise<SeriesResult> {
  return db.transaction(async (tx) => {
    const refs = series.flatMap(({ game, boxes }) => [game, ...boxes]);
    const ids =
      refs.length === 0
        ? []
        : await tx
            .select()
            .from(gameIdentifiers)
            .where(
              inArray(
                gameIdentifiers.externalId,
                refs.map(([, id]) => id),
              ),
            );
    const gameOf = ([source, externalId]: GameRef) => ids.find((i) => i.source === source && i.externalId === externalId)?.gameId;
    const expansions = new Set((await tx.select({ id: games.id }).from(games).where(isNotNull(games.baseGameId))).map((g) => g.id));
    const listed = new Set(series.flatMap(({ boxes }) => boxes).map(gameOf));
    const current = new Map(
      (await tx.select({ id: games.id, seriesId: games.seriesId }).from(games).where(isNotNull(games.seriesId))).map((g) => [g.id, g.seriesId!]),
    );

    const result: SeriesResult = { tied: 0, untied: 0, unchanged: 0, waiting: 0, refused: 0 };
    const wanted = new Map<number, number>();
    for (const { game, boxes } of series) {
      const seriesId = gameOf(game);
      for (const box of boxes) {
        const boxId = gameOf(box);
        const outcome = seriesId === undefined || boxId === undefined ? 'waiting' : expansions.has(seriesId) || listed.has(seriesId) ? 'refused' : null;
        if (outcome) {
          result[outcome]++;
          log.warn({ series: game, box }, `Box not tied to its series: ${outcome}`);
        } else wanted.set(boxId!, seriesId!);
      }
    }

    const changed = new Set<number>();
    const set = async (boxId: number, seriesId: number | null) => {
      await tx.update(games).set({ seriesId }).where(eq(games.id, boxId));
      for (const id of [boxId, seriesId, current.get(boxId)]) if (id != null) changed.add(id);
    };
    for (const [boxId, seriesId] of wanted) {
      if (current.get(boxId) === seriesId) result.unchanged++;
      else {
        await set(boxId, seriesId);
        result.tied++;
      }
    }
    for (const boxId of current.keys()) {
      if (wanted.has(boxId)) continue;
      await set(boxId, null);
      result.untied++;
    }
    // Both pages change: the sitemap tells search engines.
    if (changed.size > 0)
      await tx
        .update(games)
        .set({ changedAt: new Date() })
        .where(inArray(games.id, [...changed]));
    return result;
  });
}
