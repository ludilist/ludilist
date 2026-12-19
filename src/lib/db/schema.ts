import { boolean, date, integer, jsonb, pgTable, primaryKey, real, serial, text, timestamp, uniqueIndex, index, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Locale } from '../../i18n/locales';
import type { DataSource, EditionFormat, EditionImage, ImageCredit, SourceGame, SourceName } from '../sources';

/**
 * A game as shown on the site, rebuilt from its source records by the merge (`scripts/lib/merge.ts`):
 * never edited by hand, and every value's source is in `provenance`.
 */
export const games = pgTable(
  'games',
  {
    id: serial('id').primaryKey(),
    /** Primary name as published (often the original name). */
    name: text('name').notNull(),
    yearPublished: integer('year_published'),
    minPlayers: integer('min_players'),
    maxPlayers: integer('max_players'),
    minPlaytime: integer('min_playtime'),
    maxPlaytime: integer('max_playtime'),
    minAge: integer('min_age'),
    imageUrl: text('image_url'),
    thumbnailUrl: text('thumbnail_url'),
    /** Author and license of the image, shown under it (Wikimedia Commons images only). */
    imageCredit: jsonb('image_credit').$type<ImageCredit>(),
    /** The publisher's visuals of the game read on its website, hosted by Ludilist; empty when its editions have their own. */
    images: jsonb('images').$type<EditionImage[]>().notNull().default([]),
    /** Number of Wikimedia pages about the game (Wikidata sitelinks): orders lists in place of a rank. */
    notability: integer('notability'),
    /** The game this one expands (Wikidata P8646, or a publisher catalogue's `expansion` line); null for a game. */
    baseGameId: integer('base_game_id').references((): AnyPgColumn => games.id, { onDelete: 'set null' }),
    /** The page of the series this game is a box of (`scripts/lib/series.ts`), set by hand, never by a source; null for the others. */
    seriesId: integer('series_id').references((): AnyPgColumn => games.id, { onDelete: 'set null' }),
    /** Source of each merged field: fact group (`players`, `image`…), list (`designers`…) or `title.<locale>`. */
    provenance: jsonb('provenance').$type<Record<string, DataSource>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When its sources were last read, even unchanged: the page's "recorded on" date. */
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** When what the page shows last changed (a merge giving a different result, a new summary): the sitemap's lastmod. */
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    /** Fingerprint of the last merge, to tell a change from the same result merged again; null until the first merge that records it. */
    mergeHash: text('merge_hash'),
  },
  (t) => [index('games_base_game_id_idx').on(t.baseGameId), index('games_series_id_idx').on(t.seriesId)],
);

/** One game as described by one source, normalized; kept so that the merge can run again without calling the source. */
export const sourceRecords = pgTable(
  'source_records',
  {
    source: text('source').$type<DataSource>().notNull(),
    externalId: text('external_id').notNull(),
    payload: jsonb('payload').$type<SourceGame>().notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Pages read the latest fetch date (`dataUpdatedAtColumn`): the index spares a scan of every record.
  (t) => [primaryKey({ columns: [t.source, t.externalId] }), index('source_records_fetched_at_idx').on(t.fetchedAt)],
);

/**
 * The publishers who sent a catalogue, by catalogue slug (source `catalogue-<slug>`): each catalogue value is cited
 * under the publisher's name, with its website and the date it sent the catalogue. Written by the private catalogue
 * tooling.
 */
export const catalogues = pgTable('catalogues', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  website: text('website').notNull(),
  receivedAt: date('received_at').notNull(),
});

/** A game's ids in the sources: an external id belongs to at most one game, and an import gives a game one id per source. */
export const gameIdentifiers = pgTable(
  'game_identifiers',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    source: text('source').$type<SourceName>().notNull(),
    externalId: text('external_id').notNull(),
    /** Moved here from another page of the same game (`scripts/lib/join.ts`): its record ranks after the game's own of that source. */
    joined: boolean('joined').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.source, t.externalId] }), index('game_identifiers_game_idx').on(t.gameId)],
);

/** A game's barcodes (EAN-13), one per edition, gathered by the merge from every source; searched from the game list. */
export const gameEans = pgTable(
  'game_eans',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    ean: text('ean').notNull(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.ean] }), index('game_eans_ean_idx').on(t.ean)],
);

/**
 * The boxes of a game, one per edition key (language versions, formats, reprints), rebuilt by the merge from every source.
 * The key is the box's barcode when it has one, otherwise a slug of its title; it is unique within the game only.
 * `released` is the box's release, never the game's year; the box sides are in millimetres.
 */
export const gameEditions = pgTable(
  'game_editions',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    editionKey: text('edition_key').notNull(),
    ean: text('ean'),
    source: text('source').$type<DataSource>().notNull(),
    title: text('title').notNull(),
    publisher: text('publisher'),
    languages: text('languages').array().notNull().default([]),
    format: text('format').$type<EditionFormat>(),
    released: date('released'),
    boxHeight: integer('box_height'),
    boxLength: integer('box_length'),
    boxDepth: integer('box_depth'),
    /** The box's components as its publisher lists them, in French ("66 cartes"); translated for display. */
    contents: text('contents').array().notNull().default([]),
    /** The publisher's visuals of this box, hosted by Ludilist; the game's gallery is built from them (`src/lib/gallery.ts`). */
    images: jsonb('images').$type<EditionImage[]>().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.editionKey] }), index('game_editions_ean_idx').on(t.ean)],
);

/** Each rating site's own figures, never merged with another's. */
export const gameRatings = pgTable(
  'game_ratings',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    source: text('source').$type<DataSource>().notNull(),
    rank: integer('rank'),
    average: real('average'),
    bayesAverage: real('bayes_average'),
    usersRated: integer('users_rated'),
    weight: real('weight'),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.source] }), index('game_ratings_source_rank_idx').on(t.source, t.rank)],
);

/**
 * A game's texts per language, one row per open language: URL slug, localized title and summary written by us.
 * The row is created with the game, or by the next import when a language opens.
 */
export const gameTranslations = pgTable(
  'game_translations',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    /** From the localized title known when the row is created, else from the primary name. Never changes afterwards. */
    slug: text('slug').notNull(),
    /** Title in this language, when it differs from the primary name. */
    title: text('title'),
    summary: text('summary'),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.locale] }), uniqueIndex('game_translations_locale_slug_idx').on(t.locale, t.slug)],
);

/** Former addresses of a game: those of another page of it, joined to this one. They redirect to the game's page. */
export const gameSlugs = pgTable(
  'game_slugs',
  {
    locale: text('locale').notNull(),
    slug: text('slug').notNull(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.locale, t.slug] }), index('game_slugs_game_idx').on(t.gameId)],
);

/** Designers and artists. */
export const people = pgTable(
  'people',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    bggId: integer('bgg_id'),
    /** The person's Wikidata item: tells namesakes apart, and the same person apart under another spelling. */
    wikidataId: text('wikidata_id'),
  },
  (t) => [uniqueIndex('people_slug_idx').on(t.slug), uniqueIndex('people_bgg_id_idx').on(t.bggId), uniqueIndex('people_wikidata_id_idx').on(t.wikidataId)],
);

export const gamePeople = pgTable(
  'game_people',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    personId: integer('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['designer', 'artist'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.personId, t.role] })],
);

export const publishers = pgTable(
  'publishers',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    bggId: integer('bgg_id'),
    /** The publisher's Wikidata item: the same publisher under every name the sources give it. */
    wikidataId: text('wikidata_id'),
    // Facts of the Wikidata item (`pnpm import:publishers`), shown on the publisher's page as Wikidata's.
    /** ISO 3166-1 alpha-2 code, named in the reader's language by `Intl.DisplayNames`. */
    country: text('country'),
    founded: integer('founded'),
    dissolved: integer('dissolved'),
    website: text('website'),
    /** The group it belongs to, when Ludilist knows that publisher too. */
    parentId: integer('parent_id').references((): AnyPgColumn => publishers.id, { onDelete: 'set null' }),
    /** Title of its Wikipedia article in each open language. */
    wikipedia: jsonb('wikipedia').$type<Partial<Record<Locale, string>>>(),
    logoUrl: text('logo_url'),
    logoCredit: jsonb('logo_credit').$type<ImageCredit>(),
    /**
     * Names it had before, from the list of renames checked by hand (`scripts/lib/publisher-names.ts`), which then also
     * holds its name: no source changes it. Null for a publisher that is not in the list.
     */
    formerNames: text('former_names').array(),
  },
  (t) => [
    uniqueIndex('publishers_slug_idx').on(t.slug),
    uniqueIndex('publishers_bgg_id_idx').on(t.bggId),
    uniqueIndex('publishers_wikidata_id_idx').on(t.wikidataId),
  ],
);
/**
 * Other names of a publisher known by its Wikidata item ("Kosmos" for Franckh-Kosmos), as slugs: a source naming it
 * so without an id finds it, and the page of a merged duplicate redirects to it. A null publisher marks a name
 * given to two different items, which leads to neither. The former names of a renamed publisher are kept here too.
 */
export const publisherNames = pgTable('publisher_names', {
  slug: text('slug').primaryKey(),
  publisherId: integer('publisher_id').references(() => publishers.id, { onDelete: 'cascade' }),
});

export const gamePublishers = pgTable(
  'game_publishers',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    publisherId: integer('publisher_id')
      .notNull()
      .references(() => publishers.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.publisherId] })],
);

/** Categories and mechanics, whose reference name is BGG's English one and translations are ours; awards keep their own name. */
export const terms = pgTable(
  'terms',
  {
    id: serial('id').primaryKey(),
    kind: text('kind', { enum: ['category', 'mechanic', 'award'] }).notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    bggId: integer('bgg_id'),
  },
  (t) => [uniqueIndex('terms_kind_slug_idx').on(t.kind, t.slug), uniqueIndex('terms_kind_bgg_id_idx').on(t.kind, t.bggId)],
);

export const termTranslations = pgTable(
  'term_translations',
  {
    termId: integer('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.termId, t.locale] })],
);

export const gameTerms = pgTable(
  'game_terms',
  {
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    termId: integer('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.termId] })],
);

/**
 * External content linked to a game (reviews, videos, rules…), with its language.
 * Only the title, source and link are kept: never the content itself.
 */
export const contentLinks = pgTable(
  'content_links',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    kind: text('kind', { enum: ['review', 'video', 'rules', 'playthrough'] }).notNull(),
    title: text('title').notNull(),
    url: text('url').notNull(),
    sourceName: text('source_name').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('content_links_game_locale_idx').on(t.gameId, t.locale), uniqueIndex('content_links_url_idx').on(t.gameId, t.url)],
);
