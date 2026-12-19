/**
 * Lists the publishers that may have several pages under different names: a Wikidata publisher whose names and aliases
 * match more than one page. Each is checked by hand, then added to `publisher-names.json` (private data).
 *
 * Usage: pnpm report:publisher-names
 *
 * Reads the database and Wikidata, changes nothing. Prints one tab-separated line per publisher: its Wikidata item,
 * its name there, and its pages with their number of games.
 */
import { count, eq, sql } from 'drizzle-orm';
import { gamePublishers, publishers, sourceRecords } from '../src/lib/db/schema';
import { toPublisherItem } from '../src/lib/wikidata/parse';
import { openDb } from './lib/db';
import { suggestRenames } from './lib/publisher-names';
import { fetchEntities } from './lib/wikidata-fetch';

const { db, close } = openDb();
try {
  const pages = await db
    .select({ slug: publishers.slug, name: publishers.name, wikidataId: publishers.wikidataId, games: count() })
    .from(publishers)
    .innerJoin(gamePublishers, eq(gamePublishers.publisherId, publishers.id))
    .groupBy(publishers.id);
  // Every publisher Wikidata gives a game, even when another source's publishers are the ones shown.
  const { rows } = await db.execute<{ item: string }>(sql`
    select distinct p ->> 'wikidata' as item
    from ${sourceRecords}, jsonb_array_elements(${sourceRecords.payload} -> 'publishers') p
    where ${sourceRecords.source} = 'wikidata' and p ->> 'wikidata' is not null`);
  const items = [...(await fetchEntities(rows.map((r) => r.item))).values()].flatMap((e) => toPublisherItem(e) ?? []);
  const lines = suggestRenames(items, pages).map(({ item, pages }) => [item.id, item.name, ...pages.map((p) => `${p.slug} (${p.games})`)].join('\t'));
  process.stdout.write(['wikidata\tname\tpages', ...lines].join('\n') + '\n');
} finally {
  await close();
}
