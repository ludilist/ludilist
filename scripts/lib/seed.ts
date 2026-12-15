import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../src/lib/db/schema';
import { slugify } from '../../src/lib/format';
import type { CatalogueSource, SourceGame, SourceName } from '../../src/lib/sources';
import { isUnchanged, saveSourceGame, touchRecords } from './upsert';

const { gameIdentifiers, games, gameTranslations, sourceRecords, termTranslations, terms } = schema;
type Db = NodePgDatabase<typeof schema>;

/**
 * A game from `ludilist-games.json` (private data): its Ludilist summaries, and the facts Ludilist checked against
 * the publisher or Wikipedia (listed in `checkedAgainst`, never BGG). Every fact, and the summary, is optional:
 * a game can bring only the facts Wikidata misses.
 */
export type LudilistGame = {
  /**
   * The game, named by exactly one of: its BGG id, its Wikidata item (for a game Wikidata knows without a BGG id), or
   * the key of the game a publisher catalogue created (`catalogue`).
   */
  bggId?: number;
  wikidata?: string;
  catalogue?: { slug: string; key: string };
  name: string;
  frTitle?: string;
  year?: number;
  players?: [number, number];
  playtime?: [number, number];
  age?: number;
  designers?: string[];
  publishers?: string[];
  checkedAgainst?: string[];
  summary?: { fr: string; en: string };
};

/** French translations of terms, keyed by their English BGG name (data/terms.json). */
export type TermNames = Record<'mechanic' | 'category', Record<string, string>>;

const named = (names: string[]) => names.map((name) => ({ name }));

const catalogueSource = (g: LudilistGame): CatalogueSource | null => (g.catalogue ? `catalogue-${g.catalogue.slug}` : null);

/** The game's id, as a source and an id in that source: its BGG id, its Wikidata item or its catalogue key. */
function linkOf(g: LudilistGame): [SourceName, string] {
  if ([g.bggId, g.wikidata, g.catalogue].filter((id) => id !== undefined).length !== 1)
    throw new Error(`Ludilist game "${g.name}": give exactly one of a BGG id, a Wikidata item or a catalogue key`);
  if (g.catalogue) return [catalogueSource(g)!, g.catalogue.key];
  return g.wikidata ? ['wikidata', g.wikidata] : ['bgg', String(g.bggId)];
}

/** A Ludilist game as a source record: its checked facts win over Wikidata, except its name, which only labels it. */
export const toSourceGame = (g: LudilistGame): SourceGame => ({
  source: 'ludilist',
  externalId: g.catalogue ? `${catalogueSource(g)}:${g.catalogue.key}` : (g.wikidata ?? String(g.bggId)),
  name: g.name,
  titles: g.frTitle ? { fr: g.frTitle } : {},
  yearPublished: g.year ?? null,
  minPlayers: g.players?.[0] ?? null,
  maxPlayers: g.players?.[1] ?? null,
  minPlaytime: g.playtime?.[0] ?? null,
  maxPlaytime: g.playtime?.[1] ?? null,
  minAge: g.age ?? null,
  imageUrl: null,
  thumbnailUrl: null,
  imageCredit: null,
  designers: named(g.designers ?? []),
  artists: [],
  publishers: named(g.publishers ?? []),
  mechanics: [],
  categories: [],
  awards: [],
  rating: null,
  notability: null,
  crossIds: Object.fromEntries([linkOf(g)]),
});

/** The stored Ludilist records tied to a game, with that game's summaries, by external id. */
async function loadSeeded(db: Db) {
  const rows = await db
    .select({ externalId: sourceRecords.externalId, payload: sourceRecords.payload, gameId: gameIdentifiers.gameId })
    .from(sourceRecords)
    .innerJoin(gameIdentifiers, and(eq(gameIdentifiers.source, sourceRecords.source), eq(gameIdentifiers.externalId, sourceRecords.externalId)))
    .where(eq(sourceRecords.source, 'ludilist'));
  const summaries =
    rows.length === 0
      ? []
      : await db
          .select({ gameId: gameTranslations.gameId, locale: gameTranslations.locale, summary: gameTranslations.summary })
          .from(gameTranslations)
          .where(
            inArray(
              gameTranslations.gameId,
              rows.map((r) => r.gameId),
            ),
          );
  const summaryOf = (gameId: number, locale: string) => summaries.find((t) => t.gameId === gameId && t.locale === locale)?.summary ?? null;
  return new Map(rows.map((r) => [r.externalId, { ...r, summary: { fr: summaryOf(r.gameId, 'fr'), en: summaryOf(r.gameId, 'en') } }]));
}

/** An entry now named by another id of its game replaces the record saved under the former one: a game has one Ludilist record. */
async function dropFormerEntry(db: Db, gameId: number, externalId: string) {
  const former = await db
    .delete(gameIdentifiers)
    .where(and(eq(gameIdentifiers.gameId, gameId), eq(gameIdentifiers.source, 'ludilist'), ne(gameIdentifiers.externalId, externalId)))
    .returning({ externalId: gameIdentifiers.externalId });
  if (former.length === 0) return;
  const ids = former.map((r) => r.externalId);
  await db.delete(sourceRecords).where(and(eq(sourceRecords.source, 'ludilist'), inArray(sourceRecords.externalId, ids)));
}

/**
 * Loads the Ludilist games, their summaries and the term translations. Running it again is harmless: a game seeded
 * again with the same facts only moves its dates (`unchanged`), and its summary is written only when it differs.
 * A game named by a Wikidata item or a catalogue key waits (`waiting`) until the import or the catalogue has created
 * that game: it never creates a bare game of its own. Two entries naming the same game by two of its ids stop the seed
 * at the second one, whose facts would otherwise compete with the first's in the merge.
 */
export async function seedLudilist(db: Db, ludilistGames: LudilistGame[], termNames: TermNames) {
  const seeded = await loadSeeded(db);
  const touched: string[] = [];
  let saved = 0;
  let notMerged = 0;
  let waiting = 0;
  const entryOf = new Map<number, string>();
  const claim = (gameId: number, g: LudilistGame) => {
    const other = entryOf.get(gameId);
    if (other !== undefined) throw new Error(`Ludilist games "${other}" and "${g.name}" name the same game: keep one entry`);
    entryOf.set(gameId, g.name);
  };
  for (const g of ludilistGames) {
    const [source, id] = linkOf(g);
    const record = toSourceGame(g);
    const stored = seeded.get(record.externalId);
    let gameId: number;
    if (stored && isUnchanged(stored.payload, record)) {
      claim(stored.gameId, g);
      touched.push(record.externalId);
      gameId = stored.gameId;
    } else {
      const [known] = await db
        .select({ gameId: gameIdentifiers.gameId })
        .from(gameIdentifiers)
        .where(and(eq(gameIdentifiers.source, source), eq(gameIdentifiers.externalId, id)))
        .limit(1);
      if (!known && source !== 'bgg') {
        waiting++;
        continue;
      }
      if (known) {
        claim(known.gameId, g);
        await dropFormerEntry(db, known.gameId, record.externalId);
      }
      const merged = await saveSourceGame(db, record);
      if (merged === null) {
        notMerged++;
        continue;
      }
      saved++;
      gameId = merged;
    }
    if (!g.summary) continue;
    let rewritten = false;
    for (const locale of ['fr', 'en'] as const) {
      if (stored?.gameId === gameId && stored.summary[locale] === g.summary[locale]) continue;
      const updated = await db
        .update(gameTranslations)
        .set({ summary: g.summary[locale] })
        .where(
          and(eq(gameTranslations.gameId, gameId), eq(gameTranslations.locale, locale), sql`${gameTranslations.summary} is distinct from ${g.summary[locale]}`),
        )
        .returning({ locale: gameTranslations.locale });
      rewritten ||= updated.length > 0;
    }
    // A new or rewritten summary changes what the page shows: the sitemap tells search engines.
    if (rewritten) await db.update(games).set({ changedAt: new Date() }).where(eq(games.id, gameId));
  }
  await touchRecords(db, 'ludilist', touched);

  const names = (['mechanic', 'category'] as const).flatMap((kind) => Object.entries(termNames[kind]).map(([en, fr]) => ({ kind, en, fr })));
  if (names.length > 0) {
    const rows = await db
      .insert(terms)
      .values(names.map(({ kind, en }) => ({ kind, slug: slugify(en), name: en })))
      .onConflictDoUpdate({ target: [terms.kind, terms.slug], set: { name: sql`excluded.name` } })
      .returning({ id: terms.id, kind: terms.kind, slug: terms.slug });
    const idOf = new Map(rows.map((r) => [`${r.kind}:${r.slug}`, r.id]));
    await db
      .insert(termTranslations)
      .values(names.map(({ kind, en, fr }) => ({ termId: idOf.get(`${kind}:${slugify(en)}`)!, locale: 'fr' as const, name: fr })))
      .onConflictDoUpdate({ target: [termTranslations.termId, termTranslations.locale], set: { name: sql`excluded.name` } });
  }
  return { saved, unchanged: touched.length, notMerged, waiting };
}
