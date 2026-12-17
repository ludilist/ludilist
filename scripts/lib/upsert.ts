import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { locales, type Locale } from '../../src/i18n/locales';
import * as schema from '../../src/lib/db/schema';
import { slugify } from '../../src/lib/format';
import type { DataSource, NamedRef, SourceGame, SourceName } from '../../src/lib/sources';
import { log } from './log';
import { mergeRecords, type MergedGame } from './merge';
import { upsertPublisher } from './publishers';

const {
  games,
  gameEans,
  gameEditions,
  gameIdentifiers,
  gamePeople,
  gamePublishers,
  gameRatings,
  gameSlugs,
  gameTerms,
  gameTranslations,
  people,
  sourceRecords,
  terms,
} = schema;
type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Facts = MergedGame['facts'];
type TermKind = (typeof terms.$inferSelect)['kind'];

/** Picks a slug no game has or had in a language: the title, then title and year, then title and Ludilist id. */
async function freeSlug(tx: Tx, locale: Locale, title: string, game: Facts, gameId: number): Promise<string> {
  const base = slugify(title) || slugify(game.name) || String(gameId);
  const candidates = [base, game.yearPublished ? `${base}-${game.yearPublished}` : null];
  for (const slug of candidates) {
    if (!slug) continue;
    const [taken] = await tx
      .select({ gameId: gameTranslations.gameId })
      .from(gameTranslations)
      .where(and(eq(gameTranslations.locale, locale), eq(gameTranslations.slug, slug), ne(gameTranslations.gameId, gameId)))
      .limit(1);
    const [former] = await tx
      .select({ gameId: gameSlugs.gameId })
      .from(gameSlugs)
      .where(and(eq(gameSlugs.locale, locale), eq(gameSlugs.slug, slug), ne(gameSlugs.gameId, gameId)))
      .limit(1);
    if (!taken && !former) return slug;
  }
  return `${base}-${gameId}`;
}

/** One row per open language: a missing row gets its slug, an existing one only its new title (slugs never change). */
async function upsertTranslations(tx: Tx, gameId: number, game: Facts, titles: MergedGame['titles']) {
  const existing = await tx.select({ locale: gameTranslations.locale }).from(gameTranslations).where(eq(gameTranslations.gameId, gameId));
  for (const locale of locales) {
    const title = titles[locale];
    if (existing.some((r) => r.locale === locale)) {
      if (title) {
        await tx
          .update(gameTranslations)
          .set({ title })
          .where(and(eq(gameTranslations.gameId, gameId), eq(gameTranslations.locale, locale)));
      }
    } else {
      const slug = await freeSlug(tx, locale, title ?? game.name, game, gameId);
      await tx.insert(gameTranslations).values({ gameId, locale, slug, title: title ?? null });
    }
  }
}

/** A name with a word in capitals ("Didier LENAIN-BRAGARD"), as some catalogues write them; initials ("GB") do not count. */
const inCapitals = (name: string) => name.split(/[^\p{L}]+/u).some((word) => /^\p{Lu}{3,}$/u.test(word));

/**
 * Designer or artist: found by Wikidata item, then BGG id, then name (sources that know neither). A person found keeps
 * its slug and gets the ids it lacked; a name first written in capitals takes the spelling of the next source that writes
 * it normally. Two namesakes with different items or BGG ids are two people, the second under a suffixed slug.
 */
async function upsertNamed(tx: Tx, table: typeof people, ref: NamedRef): Promise<number> {
  const slug = slugify(ref.name);
  const ids = { ...(ref.bggId && { bggId: ref.bggId }), ...(ref.wikidata && { wikidataId: ref.wikidata }) };
  const columns = { id: table.id, name: table.name, bggId: table.bggId, wikidataId: table.wikidataId };
  const byId =
    (ref.wikidata && (await tx.select(columns).from(table).where(eq(table.wikidataId, ref.wikidata)).limit(1))[0]) ||
    (ref.bggId && (await tx.select(columns).from(table).where(eq(table.bggId, ref.bggId)).limit(1))[0]) ||
    undefined;
  if (byId) {
    // Found by item, the BGG id may already be another row's (the same person under another spelling): it stays there.
    const bggIdFree = ref.bggId && (await tx.select({ id: table.id }).from(table).where(eq(table.bggId, ref.bggId)).limit(1)).length === 0;
    await tx
      .update(table)
      .set({
        name: ref.name,
        ...(byId.bggId === null && bggIdFree && { bggId: ref.bggId }),
        ...(byId.wikidataId === null && ref.wikidata && { wikidataId: ref.wikidata }),
      })
      .where(eq(table.id, byId.id));
    return byId.id;
  }
  const [bySlug] = await tx.select(columns).from(table).where(eq(table.slug, slug)).limit(1);
  const clashes = bySlug && ((ref.bggId && bySlug.bggId !== null) || (ref.wikidata && bySlug.wikidataId !== null));
  if (bySlug && !clashes) {
    const name = ref.bggId || ref.wikidata || (inCapitals(bySlug.name) && !inCapitals(ref.name)) ? ref.name : bySlug.name;
    await tx
      .update(table)
      .set({ name, ...ids })
      .where(eq(table.id, bySlug.id));
    return bySlug.id;
  }
  const suffix = ref.wikidata ? ref.wikidata.toLowerCase() : ref.bggId;
  const [row] = await tx
    .insert(table)
    .values({ slug: bySlug ? `${slug}-${suffix}` : slug, name: ref.name, bggId: ref.bggId ?? null, wikidataId: ref.wikidata ?? null })
    .returning({ id: table.id });
  return row!.id;
}

/**
 * Mechanic, category or award: found by BGG id, otherwise by English name (term created before its BGG id was known).
 * A term renamed by a source keeps its row, slug and translations; only its name changes.
 */
async function upsertTerm(tx: Tx, kind: TermKind, ref: NamedRef): Promise<number> {
  if (ref.bggId) {
    const [byId] = await tx
      .update(terms)
      .set({ name: ref.name })
      .where(and(eq(terms.kind, kind), eq(terms.bggId, ref.bggId)))
      .returning({ id: terms.id });
    if (byId) return byId.id;
  }
  const slug = slugify(ref.name);
  const [row] = await tx
    .insert(terms)
    .values({ kind, slug, name: ref.name, bggId: ref.bggId ?? null })
    .onConflictDoUpdate({
      target: [terms.kind, terms.slug],
      set: { name: ref.name, bggId: sql`coalesce(excluded.bgg_id, ${terms.bggId})` },
    })
    .returning({ id: terms.id });
  return row!.id;
}

/**
 * Rebuilds a game from all its source records: facts with their provenance, titles, credits, terms, ratings, barcodes and editions.
 * An existing game's slug never changes (stable URLs).
 */
export async function mergeGame(tx: Tx, gameId: number) {
  const records = await tx
    .select({ payload: sourceRecords.payload })
    .from(sourceRecords)
    .innerJoin(gameIdentifiers, and(eq(gameIdentifiers.source, sourceRecords.source), eq(gameIdentifiers.externalId, sourceRecords.externalId)))
    .where(eq(gameIdentifiers.gameId, gameId))
    // Of two records of one source, the game's own comes before one joined to it.
    .orderBy(gameIdentifiers.joined, gameIdentifiers.source, gameIdentifiers.externalId);
  // A game migrated from the single-source schema has no record yet: keep it as is until its next import.
  if (records.length === 0) return;
  const merged = mergeRecords(records.map((r) => r.payload));
  const { expansionOf, ...facts } = merged.facts;

  // The date of the last change moves only when the merge gives another result; a game merged before fingerprints
  // existed just gets one, as its last change is not known.
  const mergeHash = createHash('sha256').update(JSON.stringify(merged)).digest('hex');
  const [current] = await tx.select({ mergeHash: games.mergeHash, baseGameId: games.baseGameId }).from(games).where(eq(games.id, gameId));
  const now = new Date();
  const baseGameId = await baseGameOf(tx, expansionOf, merged.provenance.baseGame, gameId);
  const changed = current?.mergeHash != null && (current.mergeHash !== mergeHash || current.baseGameId !== baseGameId);
  await tx
    .update(games)
    .set({
      ...facts,
      baseGameId,
      images: merged.images ?? [],
      provenance: merged.provenance,
      updatedAt: now,
      mergeHash,
      ...(changed && { changedAt: now }),
    })
    .where(eq(games.id, gameId));
  await upsertTranslations(tx, gameId, merged.facts, merged.titles);

  await tx.delete(gamePeople).where(eq(gamePeople.gameId, gameId));
  for (const [role, refs] of [
    ['designer', merged.lists.designers],
    ['artist', merged.lists.artists],
  ] as const) {
    for (const ref of refs) {
      const personId = await upsertNamed(tx, people, ref);
      await tx.insert(gamePeople).values({ gameId, personId, role }).onConflictDoNothing();
    }
  }

  await tx.delete(gamePublishers).where(eq(gamePublishers.gameId, gameId));
  for (const ref of merged.lists.publishers) {
    const publisherId = await upsertPublisher(tx, ref);
    await tx.insert(gamePublishers).values({ gameId, publisherId }).onConflictDoNothing();
  }

  await tx.delete(gameTerms).where(eq(gameTerms.gameId, gameId));
  for (const [kind, refs] of [
    ['mechanic', merged.lists.mechanics],
    ['category', merged.lists.categories],
    ['award', merged.lists.awards],
  ] as const) {
    for (const ref of refs) {
      const termId = await upsertTerm(tx, kind, ref);
      await tx.insert(gameTerms).values({ gameId, termId }).onConflictDoNothing();
    }
  }

  await tx.delete(gameRatings).where(eq(gameRatings.gameId, gameId));
  if (merged.ratings.length > 0) await tx.insert(gameRatings).values(merged.ratings.map((r) => ({ gameId, ...r })));

  await tx.delete(gameEans).where(eq(gameEans.gameId, gameId));
  if (merged.eans.length > 0) await tx.insert(gameEans).values(merged.eans.map((ean) => ({ gameId, ean })));

  await tx.delete(gameEditions).where(eq(gameEditions.gameId, gameId));
  if (merged.editions.length > 0) {
    await tx.insert(gameEditions).values(
      merged.editions.map((e) => ({
        gameId,
        editionKey: e.editionKey,
        ean: e.ean ?? null,
        source: e.source,
        title: e.title,
        publisher: e.publisher ?? null,
        languages: e.languages,
        format: e.format ?? null,
        released: e.released ?? null,
        boxHeight: e.box?.[0] ?? null,
        boxLength: e.box?.[1] ?? null,
        boxDepth: e.box?.[2] ?? null,
        contents: e.contents ?? [],
        images: e.images ?? [],
      })),
    );
  }
}

/**
 * The game an expansion expands; null while the site does not have it. The base is a Wikidata id, else an id of the
 * source that names it (a BGG id, or the key of a new game of a catalogue).
 */
async function baseGameOf(tx: Tx, base: string | undefined, source: DataSource | undefined, gameId: number): Promise<number | null> {
  if (base === undefined || source === undefined) return null;
  const [baseGame] = await gamesWith(tx, [/^Q\d+$/.test(base) ? ['wikidata', base] : [source, base]]);
  return baseGame === undefined || baseGame === gameId ? null : baseGame;
}

/**
 * Links the expansions saved before their base game, once that game arrives: any record naming it by its Wikidata item,
 * a BGG record naming it by its BGG id.
 */
async function linkWaitingExpansions(tx: Tx, gameId: number, source: 'wikidata' | 'bgg', baseId: string) {
  await tx.execute(sql`
    update ${games} set base_game_id = ${gameId}, changed_at = now()
    where ${games.baseGameId} is null and ${games.id} <> ${gameId} and ${games.id} in (
      select gi.game_id from ${gameIdentifiers} gi
      join ${sourceRecords} sr on sr.source = gi.source and sr.external_id = gi.external_id
      where sr.payload->>'expansionOf' = ${baseId} and (${source} = 'wikidata' or sr.source = ${source}))`);
}

/** Games holding these source ids. */
async function gamesWith(tx: Tx, ids: [SourceName, string][]): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ gameId: gameIdentifiers.gameId })
    .from(gameIdentifiers)
    .where(or(...ids.map(([source, externalId]) => and(eq(gameIdentifiers.source, source), eq(gameIdentifiers.externalId, externalId)))));
  return [...new Set(rows.map((r) => r.gameId))];
}

/**
 * Stores a source record, finds its game and merges it again. Returns the game id, or null when not merged.
 *
 * The record's own id is the strongest link: once attached to a game, the record stays there and a cross id held
 * by another game is ignored. Only `joinGames` gives a game a second id from the same source. A new record whose cross ids
 * point to several games, or to a game that already has an id from its source, is kept but merged nowhere:
 * merging two different games by mistake is worse than a missing one.
 */
export async function saveSourceGame(db: Db, record: SourceGame): Promise<number | null> {
  return db.transaction(async (tx) => {
    const fetchedAt = new Date();
    // An unchanged record still tied to its game leaves that game as merged: only the dates move. A change to the
    // merge itself needs `pnpm merge`.
    const unchanged = await tx
      .update(sourceRecords)
      .set({ fetchedAt })
      .where(
        and(
          eq(sourceRecords.source, record.source),
          eq(sourceRecords.externalId, record.externalId),
          sql`${sourceRecords.payload} = ${JSON.stringify(record)}::jsonb`,
        ),
      )
      .returning({ source: sourceRecords.source });
    if (unchanged.length > 0) {
      const [linked] = await gamesWith(tx, [[record.source, record.externalId]]);
      if (linked !== undefined) {
        await tx.update(games).set({ updatedAt: fetchedAt }).where(eq(games.id, linked));
        return linked;
      }
    }

    await tx
      .insert(sourceRecords)
      .values({ source: record.source, externalId: record.externalId, payload: record, fetchedAt })
      .onConflictDoUpdate({ target: [sourceRecords.source, sourceRecords.externalId], set: { payload: record, fetchedAt } });

    const own: [SourceName, string] = [record.source, record.externalId];
    const crossIds = Object.entries(record.crossIds) as [SourceName, string][];
    const [ownGame] = await gamesWith(tx, [own]);
    const crossGames = await gamesWith(tx, crossIds);

    let gameId: number;
    if (ownGame !== undefined) {
      gameId = ownGame;
      if (crossGames.some((g) => g !== ownGame))
        log.warn({ source: record.source, externalId: record.externalId, crossIds: record.crossIds }, 'Cross id held by another game: ignored');
    } else if (crossGames.length > 1) {
      log.warn({ source: record.source, externalId: record.externalId, crossIds: record.crossIds }, 'Cross ids point to several games: record not merged');
      return null;
    } else {
      gameId = crossGames[0] ?? (await tx.insert(games).values({ name: record.name }).returning({ id: games.id }))[0]!.id;
    }

    // An import gives a game at most one id per source: two records of one source on a game would be two games merged.
    const held = await tx.select().from(gameIdentifiers).where(eq(gameIdentifiers.gameId, gameId));
    const clashes = ([source, externalId]: [SourceName, string]) => held.some((h) => h.source === source && h.externalId !== externalId);
    if (ownGame === undefined && clashes(own)) {
      log.warn(
        { source: record.source, externalId: record.externalId, crossIds: record.crossIds },
        'Game already has an id from this source: record not merged',
      );
      return null;
    }
    // An id already held by another game keeps its game. The record's own id was checked above: on a game two records of
    // one source were joined to, it is already there.
    const links = [own, ...crossIds.filter((id) => !clashes(id))];
    await tx
      .insert(gameIdentifiers)
      .values(links.map(([source, externalId]) => ({ gameId, source, externalId })))
      .onConflictDoNothing();
    await mergeGame(tx, gameId);
    if (record.source === 'wikidata' || record.source === 'bgg') await linkWaitingExpansions(tx, gameId, record.source, record.externalId);
    return gameId;
  });
}

/**
 * The stored records of these sources that are tied to a game, keyed `source:externalId`: an import compares what it
 * fetched with them and writes only what changed, as a write costs several round trips to a distant database.
 */
export async function loadLinkedRecords(db: Db, sources: DataSource[]): Promise<Map<string, SourceGame>> {
  const rows = await db
    .select({ source: sourceRecords.source, externalId: sourceRecords.externalId, payload: sourceRecords.payload })
    .from(sourceRecords)
    .innerJoin(gameIdentifiers, and(eq(gameIdentifiers.source, sourceRecords.source), eq(gameIdentifiers.externalId, sourceRecords.externalId)))
    .where(inArray(sourceRecords.source, sources));
  return new Map(rows.map((r) => [`${r.source}:${r.externalId}`, r.payload]));
}

/** Whether a fetched record equals the stored one; the JSON round trip drops undefined fields, as storing it does. */
export function isUnchanged(stored: SourceGame | undefined, record: SourceGame): boolean {
  return stored !== undefined && isDeepStrictEqual(stored, JSON.parse(JSON.stringify(record)));
}

/** Records fetched again unchanged: only their fetch date and their games' update date move, as in `saveSourceGame`. */
export async function touchRecords(db: Db, source: DataSource, externalIds: string[]): Promise<void> {
  if (externalIds.length === 0) return;
  await db.transaction(async (tx) => {
    const fetchedAt = new Date();
    await tx
      .update(sourceRecords)
      .set({ fetchedAt })
      .where(and(eq(sourceRecords.source, source), inArray(sourceRecords.externalId, externalIds)));
    await tx
      .update(games)
      .set({ updatedAt: fetchedAt })
      .where(
        inArray(
          games.id,
          tx
            .select({ id: gameIdentifiers.gameId })
            .from(gameIdentifiers)
            .where(and(eq(gameIdentifiers.source, source), inArray(gameIdentifiers.externalId, externalIds))),
        ),
      );
  });
}
