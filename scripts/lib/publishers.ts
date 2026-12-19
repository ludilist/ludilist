import { and, eq, isNotNull, isNull, ne, notExists, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import { slugify } from '../../src/lib/format';
import type { NamedRef } from '../../src/lib/sources';
import { words } from '../../src/lib/wikipedia/publishers';

const { gamePublishers, publisherNames, publishers } = schema;
type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Row = typeof publishers.$inferSelect;

async function findBy(tx: Tx, where: ReturnType<typeof eq>): Promise<Row | undefined> {
  const [row] = await tx.select().from(publishers).where(where).limit(1);
  return row;
}

/** A BGG id for this row, unless another publisher already holds it. */
async function freeBggId(tx: Tx, bggId: number | null | undefined, rowId?: number): Promise<number | null> {
  if (!bggId) return null;
  const holder = await findBy(tx, eq(publishers.bggId, bggId));
  return !holder || holder.id === rowId ? bggId : null;
}

/** Records the slugs of a Wikidata publisher's names; a slug already given to another item leads to neither. */
async function recordNames(tx: Tx, row: Row, ref: NamedRef) {
  const slugs = new Set([ref.name, ref.writtenAs].flatMap((n) => (n ? [slugify(n)] : [])).filter((s) => s && s !== row.slug));
  for (const slug of slugs) {
    await tx
      .insert(publisherNames)
      .values({ slug, publisherId: row.id })
      .onConflictDoUpdate({
        target: publisherNames.slug,
        set: { publisherId: sql`case when ${publisherNames.publisherId} = excluded.publisher_id then excluded.publisher_id end` },
      });
  }
}

/**
 * The publisher of a source's reference: by Wikidata item, then BGG id, then a known other name, then the name's slug.
 * A row found by name takes the reference's ids when it has none; one with other ids is another publisher.
 */
export async function upsertPublisher(tx: Tx, ref: NamedRef): Promise<number> {
  const slug = slugify(ref.name);
  let row = ref.wikidata ? await findBy(tx, eq(publishers.wikidataId, ref.wikidata)) : undefined;
  if (!row && ref.bggId) {
    const byBgg = await findBy(tx, eq(publishers.bggId, ref.bggId));
    if (byBgg && (!ref.wikidata || byBgg.wikidataId === null)) row = byBgg;
  }
  const bySlug = row ? undefined : await findBy(tx, eq(publishers.slug, slug));
  // A publisher named exactly so comes before one that is only known under that name too.
  if (!row && !ref.wikidata && !bySlug?.wikidataId) {
    const [named] = await tx
      .select({ publisher: publishers })
      .from(publisherNames)
      .innerJoin(publishers, eq(publishers.id, publisherNames.publisherId))
      .where(eq(publisherNames.slug, slug))
      .limit(1);
    row = named?.publisher;
  }
  if (!row && bySlug && (!ref.bggId || bySlug.bggId === null || bySlug.bggId === ref.bggId) && (!ref.wikidata || bySlug.wikidataId === null)) row = bySlug;

  if (row) {
    // Only a source that knows the publisher's ids renames it: a bare name may be any of its spellings. None renames a
    // publisher of the list of renames, which holds its name.
    const known = row.formerNames === null && Boolean(ref.wikidata || (ref.bggId && row.bggId === ref.bggId));
    const update = {
      ...(known ? { name: ref.name } : {}),
      ...(ref.wikidata && !row.wikidataId ? { wikidataId: ref.wikidata } : {}),
      ...(ref.bggId && row.bggId === null ? { bggId: await freeBggId(tx, ref.bggId, row.id) } : {}),
    };
    if (Object.keys(update).length > 0) [row] = await tx.update(publishers).set(update).where(eq(publishers.id, row.id)).returning();
  } else {
    const suffix = ref.bggId ?? ref.wikidata?.toLowerCase();
    [row] = await tx
      .insert(publishers)
      .values({ slug: bySlug ? `${slug}-${suffix}` : slug, name: ref.name, bggId: await freeBggId(tx, ref.bggId), wikidataId: ref.wikidata ?? null })
      .returning();
  }
  if (ref.wikidata) await recordNames(tx, row!, ref);
  return row!.id;
}

/** Credits to a publisher the games of another one, which keeps them until its row is deleted. */
export async function copyGames(tx: Tx, from: number, into: number) {
  await tx.execute(sql`
    insert into ${gamePublishers} (game_id, publisher_id)
    select game_id, ${into} from ${gamePublishers} where publisher_id = ${from}
    on conflict do nothing`);
}

/**
 * Folds into a Wikidata publisher the rows named like one of its other names ("Kosmos" into Franckh-Kosmos):
 * their games move over and the row is deleted, its slug now leading to the publisher's page.
 * A publisher of the list of renames is never folded: a person chose its page. Returns the number of rows folded.
 */
export async function foldPublishers(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    // A name with exactly the significant words of one Wikidata publisher ("Zoch" for Zoch Verlag) is one of its names.
    const all = await tx
      .select({ id: publishers.id, slug: publishers.slug, name: publishers.name, wikidataId: publishers.wikidataId, formerNames: publishers.formerNames })
      .from(publishers);
    const tiedByWords = new Map<string, number | null>();
    for (const p of all.filter((p) => p.wikidataId)) {
      const key = words(p.name).join(' ');
      if (key) tiedByWords.set(key, tiedByWords.has(key) && tiedByWords.get(key) !== p.id ? null : p.id);
    }
    for (const p of all.filter((p) => !p.wikidataId && p.formerNames === null)) {
      const into = tiedByWords.get(words(p.name).join(' '));
      if (into) await tx.insert(publisherNames).values({ slug: p.slug, publisherId: into }).onConflictDoNothing();
    }
    const duplicates = await tx
      .select({ id: publishers.id, into: publisherNames.publisherId })
      .from(publishers)
      .innerJoin(publisherNames, eq(publisherNames.slug, publishers.slug))
      .where(
        and(
          isNull(publishers.wikidataId),
          isNull(publishers.formerNames),
          isNotNull(publisherNames.publisherId),
          ne(publisherNames.publisherId, publishers.id),
        ),
      );
    for (const { id, into } of duplicates) {
      await copyGames(tx, id, into!);
      await tx.delete(publishers).where(eq(publishers.id, id));
    }
    // Rows left without any game are no page: their names stay with their publisher.
    await tx.delete(publishers).where(
      and(
        isNull(publishers.wikidataId),
        isNull(publishers.formerNames),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(gamePublishers)
            .where(eq(gamePublishers.publisherId, publishers.id)),
        ),
      ),
    );
    return duplicates.length;
  });
}
