/**
 * Imports board games from Wikidata (CC0): every game item that has exactly one BGG id, not shared with another item,
 * then the published games without a BGG id, unless a game of the same name is already known (it may be the same one),
 * then the expansions of board games (P8646), after the games so that their base is known; an expansion is often named
 * like its base, so the namesake and publication rules do not apply to it.
 * Each game's image is its box, the non-free lead image of its English Wikipedia article, except for the games listed
 * in data/image-removals.json; else its Commons image (P18), with its author and license, credited under the image.
 *
 * Usage: pnpm import:wikidata [--limit 200] [--only Q1,Q2]
 *
 * --only refreshes just those games, in seconds: enough to apply a new entry of data/image-removals.json.
 *
 * Calls are sequential with a pause, identified by a User-Agent, and back off when Wikidata is overloaded.
 * Each game goes through the shared pipeline (store, link, merge): running it again updates without duplicating.
 * A game fetched unchanged skips that pipeline: only its dates move, so that a run writes little to the database.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  coverArticles,
  expansionItems,
  imageFile,
  isPublishedGame,
  onlyItems,
  referencedIds,
  toSourceGame,
  unambiguousPairs,
  type GenreTerms,
  type WikidataEntity,
} from '../src/lib/wikidata/parse';
import { fetchCovers, fetchImages } from './lib/wikimedia-images-fetch';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { loadNamesakes } from './lib/namesakes';
import { foldPublishers } from './lib/publishers';
import { isUnchanged, loadLinkedRecords, saveSourceGame, touchRecords } from './lib/upsert';
import { fetchEntities, listBoardGames, listExpansions, listGamesWithoutBgg } from './lib/wikidata-fetch';

const BATCH_SIZE = 50;

/** Games whose rights holder asked for their box to be removed: they keep their Commons image, if any. */
const removedCovers = new Set(
  (JSON.parse(readFileSync('data/image-removals.json', 'utf8')) as { wikidata: string }[]).map((r) => r.wikidata),
);

const genres = JSON.parse(readFileSync('data/wikidata-genres.json', 'utf8')) as GenreTerms;

const { values } = parseArgs({ options: { limit: { type: 'string' }, only: { type: 'string' } } });
const limit = values.limit ? Number(values.limit) : Number.POSITIVE_INFINITY;

const rows = await listBoardGames();
const { pairs, skipped: ambiguous } = unambiguousPairs(rows);
const withoutBgg = await listGamesWithoutBgg();
const games: { item: string; bggId: string | null; expansion?: true }[] = [...pairs, ...withoutBgg.map((item) => ({ item, bggId: null }))];
const expansions = expansionItems(await listExpansions(), new Set(games.map((g) => g.item))).map((e) => ({ ...e, expansion: true as const }));
const listed = [...games, ...expansions];
let todo = listed.slice(0, limit);
if (values.only !== undefined) {
  const { items, missing } = onlyItems(
    listed,
    values.only
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
  if (missing.length > 0) log.warn({ missing }, 'Requested items not listed as board games on Wikidata: not imported');
  todo = items;
}
log.info({ items: rows.length, ambiguous, withoutBgg: withoutBgg.length, expansions: expansions.length, todo: todo.length }, 'Wikidata games listed');

const { db, close } = openDb();
// People and publishers are shared by many games: each is fetched once.
const refs = new Map<string, WikidataEntity>();
let saved = 0;
let unchanged = 0;
let notMerged = 0;
let unnamed = 0;
let namesakes = 0;
let unpublished = 0;
let failed = 0;
try {
  const known = await loadNamesakes(db);
  const stored = await loadLinkedRecords(db, ['wikidata']);
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE);
    const entities = await fetchEntities(batch.map((p) => p.item));
    for (const { item, bggId, expansion } of batch) {
      const entity = entities.get(item);
      if (bggId === null && !expansion && entity && !isPublishedGame(entity)) {
        entities.delete(item);
        unpublished++;
      }
    }
    const missingRefs = [...new Set([...entities.values()].flatMap(referencedIds))].filter((id) => !refs.has(id));
    for (const [id, ref] of await fetchEntities(missingRefs)) refs.set(id, ref);
    const covers = await fetchCovers(coverArticles([...entities.values()], removedCovers));
    const images = await fetchImages([...new Set([...entities.values()].flatMap((e) => imageFile(e) ?? []))]);

    const touched: string[] = [];
    for (const { item, bggId, expansion } of batch) {
      const entity = entities.get(item);
      if (!entity && bggId === null) continue;
      const game = entity && toSourceGame(entity, refs, bggId, images, covers, genres);
      if (!game) {
        unnamed++;
        continue;
      }
      if (bggId === null && !expansion && known.has(game)) {
        namesakes++;
        log.debug({ item, name: game.name }, 'Game of the same name already known: not imported');
        continue;
      }
      if (isUnchanged(stored.get(`wikidata:${game.externalId}`), game)) {
        touched.push(game.externalId);
        known.add(game);
        continue;
      }
      // One failing game must not lose the rest of the batch: it will be retried on the next import.
      try {
        if ((await saveSourceGame(db, game)) === null) notMerged++;
        else {
          saved++;
          known.add(game);
        }
      } catch (err) {
        failed++;
        log.error({ err, item }, 'Game not saved');
      }
    }
    await touchRecords(db, 'wikidata', touched);
    unchanged += touched.length;
    log.info({ done: i + batch.length, unchanged, saved, notMerged, unnamed, namesakes, unpublished, failed }, 'Wikidata batch processed');
  }
  log.info({ folded: await foldPublishers(db) }, 'Publishers folded');
} finally {
  await close();
}
log.info({ unchanged, saved, notMerged, unnamed, namesakes, unpublished, ambiguous, failed }, 'Import finished');
if (failed > 0) process.exitCode = 1;
