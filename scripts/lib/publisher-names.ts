import { and, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import { slugify } from '../../src/lib/format';
import type { PublisherItem } from '../../src/lib/wikidata/parse';
import { copyGames, type Tx } from './publishers';

const { gamePublishers, games, publisherNames, publishers } = schema;
type Db = NodePgDatabase<typeof schema>;

/**
 * A publisher that changed its name, checked by hand (`publisher-names.json`, private data): the same company under a
 * new name, not a brand bought by another, which keeps its page and links to its group.
 */
export type PublisherRename = {
  /** Address of the page kept, which never changes. */
  slug: string;
  /** Its current name, whatever the sources call it. */
  name: string;
  formerly: string[];
  /** Its Wikidata item, so that an import finds this publisher rather than creating another. */
  wikidata?: string;
  /** Where the change of name was checked. */
  source: string;
};

const slugsOf = (r: PublisherRename) => [...new Set([r.slug, ...[r.name, ...r.formerly].map(slugify)])];

/** Throws on an incomplete entry, or when two entries claim the same name, address or Wikidata item. */
export function checkRenames(renames: PublisherRename[]) {
  const claimed = new Map<string, string>();
  for (const r of renames) {
    if (!r.slug || r.slug !== slugify(r.slug)) throw new Error(`Publisher rename "${r.slug}": not an address`);
    if (!r.name?.trim() || !r.formerly?.length || [r.name, ...r.formerly].some((n) => !slugify(n)))
      throw new Error(`Publisher rename "${r.slug}": a name is missing`);
    if (r.formerly.includes(r.name)) throw new Error(`Publisher rename "${r.slug}": its current name is also a former one`);
    if (r.wikidata !== undefined && !/^Q\d+$/.test(r.wikidata)) throw new Error(`Publisher rename "${r.slug}": not a Wikidata item`);
    if (!r.source?.startsWith('https://')) throw new Error(`Publisher rename "${r.slug}": no source`);
    for (const key of [...slugsOf(r), ...(r.wikidata ? [r.wikidata] : [])]) {
      const other = claimed.get(key);
      if (other) throw new Error(`Publisher renames "${other}" and "${r.slug}" both claim "${key}"`);
      claimed.set(key, r.slug);
    }
  }
}

async function applyRename(tx: Tx, rename: PublisherRename): Promise<{ changed: boolean; folded: number } | null> {
  const [kept] = await tx.select().from(publishers).where(eq(publishers.slug, rename.slug)).limit(1);
  if (!kept) return null;
  const item = rename.wikidata ?? kept.wikidataId;
  if (kept.wikidataId && kept.wikidataId !== item) throw new Error(`Publisher rename "${rename.slug}": its page is tied to ${kept.wikidataId}`);

  const slugs = slugsOf(rename).filter((s) => s !== kept.slug);
  const duplicates = await tx
    .select()
    .from(publishers)
    .where(and(ne(publishers.id, kept.id), or(inArray(publishers.slug, slugs), item ? eq(publishers.wikidataId, item) : undefined)));
  const foreign = duplicates.find((d) => d.wikidataId && d.wikidataId !== item);
  if (foreign) throw new Error(`Publisher rename "${rename.slug}": "${foreign.slug}" is another publisher, ${foreign.wikidataId}`);
  const ids = duplicates.map((d) => d.id);
  const redirected = [...new Set([...slugs, ...duplicates.map((d) => d.slug)])];
  if (redirected.length > 0) {
    const [taken] = await tx
      .select({ slug: publisherNames.slug })
      .from(publisherNames)
      .where(
        and(
          inArray(publisherNames.slug, redirected),
          isNotNull(publisherNames.publisherId),
          sql`${publisherNames.publisherId} <> all(${sql.param([kept.id, ...ids])}::int[])`,
        ),
      )
      .limit(1);
    if (taken) throw new Error(`Publisher rename "${rename.slug}": "${taken.slug}" already leads to another publisher`);
  }

  // Deleting a publisher deletes the names that lead to it and unties its subsidiaries: they move first.
  for (const { id } of duplicates) {
    await copyGames(tx, id, kept.id);
    await tx.update(publisherNames).set({ publisherId: kept.id }).where(eq(publisherNames.publisherId, id));
    await tx
      .update(publishers)
      .set({ parentId: kept.id })
      .where(and(eq(publishers.parentId, id), ne(publishers.id, kept.id)));
    await tx.delete(publishers).where(eq(publishers.id, id));
  }
  for (const slug of redirected) {
    await tx
      .insert(publisherNames)
      .values({ slug, publisherId: kept.id })
      .onConflictDoUpdate({ target: publisherNames.slug, set: { publisherId: kept.id } });
  }

  const changed =
    duplicates.length > 0 || kept.name !== rename.name || kept.wikidataId !== item || JSON.stringify(kept.formerNames) !== JSON.stringify(rename.formerly);
  if (changed) {
    const bggId = kept.bggId ?? duplicates.find((d) => d.bggId)?.bggId ?? null;
    await tx.update(publishers).set({ name: rename.name, formerNames: rename.formerly, wikidataId: item, bggId }).where(eq(publishers.id, kept.id));
    // Their pages show the publisher's name: the date has them purged from the cache and read again by search engines.
    const published = tx.select({ id: gamePublishers.gameId }).from(gamePublishers).where(eq(gamePublishers.publisherId, kept.id));
    await tx.update(games).set({ changedAt: new Date() }).where(inArray(games.id, published));
  }
  return { changed, folded: duplicates.length };
}

/**
 * Gives each renamed publisher one page under its current name: the pages of its former names are folded into it and
 * redirect there, and a source still using such a name finds it. An entry whose page does not exist is skipped.
 * Applying the same list again changes nothing.
 */
export async function applyPublisherNames(db: Db, renames: PublisherRename[]): Promise<{ changed: number; folded: number; missing: number }> {
  checkRenames(renames);
  return db.transaction(async (tx) => {
    const total = { changed: 0, folded: 0, missing: 0 };
    for (const rename of renames) {
      const result = await applyRename(tx, rename);
      if (!result) total.missing++;
      else {
        total.changed += Number(result.changed);
        total.folded += result.folded;
      }
    }
    return total;
  });
}

type Page = { slug: string; name: string; wikidataId: string | null; games: number };

/**
 * Wikidata publishers whose names and aliases match several pages of the site: renames to check by hand, as an alias
 * may also be a brand or a namesake.
 */
export function suggestRenames(items: PublisherItem[], pages: Page[]): { item: PublisherItem; pages: Page[] }[] {
  return items.flatMap((item) => {
    // A name without Latin letters has an empty slug, which says nothing.
    const slugs = new Set(item.names.map(slugify).filter(Boolean));
    const matching = pages.filter((p) => (p.wikidataId ? p.wikidataId === item.id : slugs.has(p.slug)));
    return matching.length > 1 ? [{ item, pages: matching.toSorted((a, b) => b.games - a.games) }] : [];
  });
}
