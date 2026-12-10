/**
 * Rebuilds every game from its stored source records, without calling any source.
 *
 * Usage: pnpm merge
 *
 * Run it after changing the merge rules or the source priority, or after opening a language
 * (it creates the missing language rows and their slugs). Publishers left as a duplicate of a Wikidata publisher are folded into it.
 */
import { asc, gt } from 'drizzle-orm';
import { games } from '../src/lib/db/schema';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { foldPublishers } from './lib/publishers';
import { mergeGame } from './lib/upsert';

const BATCH_SIZE = 500;

const { db, close } = openDb();
let merged = 0;
try {
  for (let lastId = 0; ; ) {
    const batch = await db.select({ id: games.id }).from(games).where(gt(games.id, lastId)).orderBy(asc(games.id)).limit(BATCH_SIZE);
    if (batch.length === 0) break;
    for (const { id } of batch) await db.transaction((tx) => mergeGame(tx, id));
    merged += batch.length;
    lastId = batch.at(-1)!.id;
    log.info({ merged }, 'Games merged');
  }
  log.info({ folded: await foldPublishers(db) }, 'Publishers folded');
} finally {
  await close();
}
log.info({ merged }, 'Merge finished');
