import { and, asc, eq, gte, inArray, isNotNull, lte, max, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { locales, type Locale } from '../i18n';
import type { Db } from './db/client';
import {
  contentLinks,
  gameEans,
  gameEditions,
  catalogues,
  gameIdentifiers,
  gamePeople,
  gameRatings,
  gamePublishers,
  games,
  gameSlugs,
  gameTerms,
  gameTranslations,
  people,
  publishers,
  sourceRecords,
  termTranslations,
  terms,
} from './db/schema';
import type { Filters } from './filters';
import { normalizeEan } from './ean';
import {
  byPriority,
  isCatalogue,
  isPublisherSite,
  isShop,
  PUBLIC_SOURCES,
  suppliesField,
  type EditionFormat,
  type EditionImage,
  type DataSource,
  type SourceGame,
  type SourceName,
} from './sources';
import { PLAYER_STEPS } from './tracks';

export const PAGE_SIZE = 48;

/**
 * Publication threshold: a game page is offered to search engines only with its year and player count; an expansion
 * needs only its player count, as its base game gives the context (a catalogue's expansion has no original year).
 * Thinner pages stay reachable but carry `noindex` and are left out of the sitemaps (Google penalizes thin pages).
 */
export const isIndexable = (game: { yearPublished: number | null; minPlayers: number | null; baseGameId: number | null }) =>
  game.minPlayers != null && (game.yearPublished != null || game.baseGameId != null);
/** Same rule as `isIndexable`, in SQL. */
export const indexableGames = and(isNotNull(games.minPlayers), or(isNotNull(games.yearPublished), isNotNull(games.baseGameId)));

export type GameCard = {
  id: number;
  slug: string;
  name: string;
  title: string;
  yearPublished: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytime: number | null;
  maxPlaytime: number | null;
  minAge: number | null;
  thumbnailUrl: string | null;
  /** Shown with an "Expansion" label in every list. */
  isExpansion: boolean;
  /** Stands for a series of games, shown with a "Series" label. */
  isSeries: boolean;
};

const cardColumns = {
  id: games.id,
  slug: gameTranslations.slug,
  name: games.name,
  yearPublished: games.yearPublished,
  minPlayers: games.minPlayers,
  maxPlayers: games.maxPlayers,
  minPlaytime: games.minPlaytime,
  maxPlaytime: games.maxPlaytime,
  minAge: games.minAge,
  thumbnailUrl: games.thumbnailUrl,
  isExpansion: sql<boolean>`${games.baseGameId} is not null`,
  isSeries: sql<boolean>`${games.id} in (select box.series_id from ${games} box where box.series_id is not null)`,
  localTitle: gameTranslations.title,
};

const translationJoin = (locale: Locale) => and(eq(gameTranslations.gameId, games.id), eq(gameTranslations.locale, locale));

// Games with a Ludilist summary come first (they are the ones worth discovering), then complete pages, then the
// best-known games: otherwise traditional games without a publication year, such as chess, would lead.
const byInterest = [sql`${gameTranslations.summary} is null`, sql`not (${indexableGames})`, sql`${games.notability} desc nulls last`, asc(games.name)] as const;

const toCard = ({ localTitle, ...r }: { localTitle: string | null } & Omit<GameCard, 'title'>): GameCard => ({
  ...r,
  title: localTitle ?? r.name,
});

/**
 * When the sources were last read, as a column a page's query selects: the page then gets it with its own data,
 * without a query of its own, as each query is a round trip to the database. Postgres computes it once per query.
 */
export const dataUpdatedAtColumn = sql<Date | null>`(select max(${sourceRecords.fetchedAt}) from ${sourceRecords})`.mapWith(sourceRecords.fetchedAt);

/** The date carried by a page's rows; a page without rows (an empty search) reads it on its own. */
const dateOf = async (db: Db, rows: { dataUpdatedAt: Date | null }[]) => (rows.length > 0 ? rows[0]!.dataUpdatedAt : dataUpdatedAt(db));

/** The first `limit` games of the list order, without counting the total (home page). */
export async function listTopGames(db: Db, locale: Locale, limit: number): Promise<{ items: GameCard[]; dataUpdatedAt: Date | null }> {
  const rows = await db
    .select({ card: cardColumns, dataUpdatedAt: dataUpdatedAtColumn })
    .from(games)
    .innerJoin(gameTranslations, translationJoin(locale))
    .orderBy(...byInterest)
    .limit(limit);
  return { items: rows.map((r) => toCard(r.card)), dataUpdatedAt: await dateOf(db, rows) };
}

const likeEscaped = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const accentless = (column: SQL | AnyColumn) => sql`unaccent(${column})`;
const localTitleOrName = sql`coalesce(${gameTranslations.title}, ${games.name})`;

/** SQL conditions for the list criteria. A game whose filtered value is unknown is left out: nothing says it suits the request. */
function filterConditions(filters: Filters): SQL[] {
  const conditions: SQL[] = [];
  const longest = sql`coalesce(${games.maxPlaytime}, ${games.minPlaytime})`;
  const mostPlayers = sql`coalesce(${games.maxPlayers}, ${games.minPlayers})`;
  if (filters.q) {
    const pattern = `%${likeEscaped(filters.q)}%`;
    const byName = [sql`${accentless(localTitleOrName)} ilike unaccent(${pattern})`, sql`${accentless(games.name)} ilike unaccent(${pattern})`];
    // A barcode typed or scanned into the search box finds the game of that edition.
    const ean = normalizeEan(filters.q);
    const byEan = ean ? [sql`${games.id} in (select ${gameEans.gameId} from ${gameEans} where ${gameEans.ean} = ${ean})`] : [];
    conditions.push(or(...byName, ...byEan)!);
  }
  if (filters.players !== undefined) {
    // The last box reads "8+": any game that seats that many or more.
    const seats = sql`${mostPlayers} >= ${filters.players}`;
    conditions.push(filters.players === PLAYER_STEPS.at(-1) ? seats : and(lte(games.minPlayers, filters.players), seats)!);
  }
  if (filters.time !== undefined) conditions.push(sql`${longest} <= ${filters.time}`);
  if (filters.age !== undefined) conditions.push(lte(games.minAge, filters.age));
  if (filters.from !== undefined) conditions.push(gte(games.yearPublished, filters.from));
  if (filters.to !== undefined) conditions.push(lte(games.yearPublished, filters.to));
  return conditions;
}

/** Games a person designed (or illustrated); the person may be a column of an enclosing query. */
export const designedBy = (personId: number | AnyColumn, role: 'designer' | 'artist' = 'designer') =>
  sql`${games.id} in (select ${gamePeople.gameId} from ${gamePeople} where ${gamePeople.personId} = ${personId} and ${gamePeople.role} = ${role})`;
/** Games a publisher published; the publisher may be a column of an enclosing query. */
export const publishedBy = (publisherId: number | AnyColumn) =>
  sql`${games.id} in (select ${gamePublishers.gameId} from ${gamePublishers} where ${gamePublishers.publisherId} = ${publisherId})`;

/** The games of a designer, illustrator or publisher page. */
export type CreditScope = { designer: number } | { artist: number } | { publisher: number };
const scopeCondition = (scope: CreditScope) =>
  'designer' in scope ? designedBy(scope.designer) : 'artist' in scope ? designedBy(scope.artist, 'artist') : publishedBy(scope.publisher);

/**
 * Games matching `filters`, within `scope` when given: those with a Ludilist summary first, then complete pages, then the best-known.
 * With a name, titles that start with it come first. `total` counts the matching games; it is 0 past the last page,
 * where the window that counts them has no row.
 */
export async function listGames(
  db: Db,
  locale: Locale,
  page: number,
  filters: Filters = {},
  scope?: CreditScope,
): Promise<{ items: GameCard[]; total: number; dataUpdatedAt: Date | null }> {
  const where = and(...filterConditions(filters), scope && scopeCondition(scope));
  const startsWith = filters.q ? [sql`${accentless(localTitleOrName)} ilike unaccent(${`${likeEscaped(filters.q)}%`}) desc`] : [];
  const rows = await db
    .select({ card: cardColumns, total: sql<number>`count(*) over ()`.mapWith(Number), dataUpdatedAt: dataUpdatedAtColumn })
    .from(games)
    .innerJoin(gameTranslations, translationJoin(locale))
    .where(where)
    .orderBy(...startsWith, ...byInterest)
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return { items: rows.map((r) => toCard(r.card)), total: rows[0]?.total ?? 0, dataUpdatedAt: await dateOf(db, rows) };
}

/** A JSON array of what `query` returns, empty rather than null when it returns nothing. */
const jsonList = <T>(query: SQL) => sql<T[]>`coalesce((${query}), '[]'::json)`;

/** The slug and title of the game this column of an enclosing query names: the base of an expansion, the series of a box. */
const linkedGame = (id: AnyColumn, locale: Locale) =>
  sql<{ id: number; slug: string; title: string } | null>`(select json_build_object('id', linked.id, 'slug', lt.slug, 'title', coalesce(lt.title, linked.name))
    from ${games} linked join ${gameTranslations} lt on lt.game_id = linked.id and lt.locale = ${locale}
    where linked.id = ${id})`;

/** The cards of the games that `condition` picks among `tied`, oldest first: the expansions of a game, the boxes of a series. */
const cardsOf = (condition: SQL, locale: Locale) =>
  jsonList<Omit<GameCard, 'isExpansion' | 'isSeries'>>(
    sql`select json_agg(json_build_object('id', tied.id, 'slug', tt.slug, 'name', tied.name, 'title', coalesce(tt.title, tied.name),
          'yearPublished', tied.year_published, 'minPlayers', tied.min_players, 'maxPlayers', tied.max_players,
          'minPlaytime', tied.min_playtime, 'maxPlaytime', tied.max_playtime, 'minAge', tied.min_age, 'thumbnailUrl', tied.thumbnail_url)
          order by tied.year_published nulls last, coalesce(tt.title, tied.name))
        from ${games} tied join ${gameTranslations} tt on tt.game_id = tied.id and tt.locale = ${locale}
        where ${condition}`,
  );

/**
 * A game by its slug in `locale`: the slug of another language does not match.
 * One query reads the whole page: its lists come as JSON arrays from correlated subqueries.
 */
export async function getGame(db: Db, locale: Locale, slug: string) {
  const [found] = await db
    .select({
      game: games,
      dataUpdatedAt: dataUpdatedAtColumn,
      translations: jsonList<{ locale: string; slug: string; title: string | null; summary: string | null }>(
        sql`select json_agg(json_build_object('locale', gt.locale, 'slug', gt.slug, 'title', gt.title, 'summary', gt.summary))
            from ${gameTranslations} gt where gt.game_id = ${games.id}`,
      ),
      credits: jsonList<{ name: string; slug: string; role: 'designer' | 'artist' }>(
        sql`select json_agg(json_build_object('name', p.name, 'slug', p.slug, 'role', gp.role) order by p.name)
            from ${gamePeople} gp join ${people} p on p.id = gp.person_id where gp.game_id = ${games.id}`,
      ),
      publishers: jsonList<{ name: string; slug: string }>(
        sql`select json_agg(json_build_object('name', p.name, 'slug', p.slug) order by p.name)
            from ${gamePublishers} gp join ${publishers} p on p.id = gp.publisher_id where gp.game_id = ${games.id}`,
      ),
      terms: jsonList<{ kind: 'category' | 'mechanic' | 'award'; name: string; localName: string | null }>(
        sql`select json_agg(json_build_object('kind', t.kind, 'name', t.name, 'localName', tt.name))
            from ${gameTerms} gt join ${terms} t on t.id = gt.term_id
            left join ${termTranslations} tt on tt.term_id = t.id and tt.locale = ${locale}
            where gt.game_id = ${games.id}`,
      ),
      links: jsonList<{ locale: string; kind: ContentKind; title: string; url: string; sourceName: string; publishedAt: string | null }>(
        sql`select json_agg(json_build_object('locale', cl.locale, 'kind', cl.kind, 'title', cl.title, 'url', cl.url,
              'sourceName', cl.source_name, 'publishedAt', cl.published_at))
            from ${contentLinks} cl where cl.game_id = ${games.id}`,
      ),
      identifiers: jsonList<Identifier>(
        sql`select json_agg(json_build_object('source', gi.source, 'externalId', gi.external_id, 'url', sr.payload->>'url', 'publisherSite', sr.payload->'publisherSite',
              'record', case when exists (select 1 from ${gameIdentifiers} twin
                  where twin.game_id = gi.game_id and twin.source = gi.source and twin.external_id <> gi.external_id) then sr.payload end,
              'catalogue', case when c.slug is null then null
                else json_build_object('name', c.name, 'website', c.website, 'receivedAt', c.received_at) end)
                order by gi.joined, gi.source, gi.external_id)
            from ${gameIdentifiers} gi
            left join ${sourceRecords} sr on sr.source = gi.source and sr.external_id = gi.external_id
            left join ${catalogues} c on gi.source = 'catalogue-' || c.slug
            where gi.game_id = ${games.id}`,
      ),
      bggRating: sql<{ rank: number | null; average: number | null; usersRated: number | null } | null>`(select json_build_object(
              'rank', r.rank, 'average', r.average, 'usersRated', r.users_rated)
            from ${gameRatings} r where r.game_id = ${games.id} and r.source = 'bgg')`,
      eans: jsonList<string>(sql`select json_agg(ge.ean order by ge.ean) from ${gameEans} ge where ge.game_id = ${games.id}`),
      editions: jsonList<GameEdition>(
        sql`select json_agg(json_build_object('editionKey', ed.edition_key, 'ean', ed.ean, 'title', ed.title, 'publisher', ed.publisher, 'languages', ed.languages,
              'format', ed.format, 'released', ed.released, 'box', case when ed.box_height is null then null
                else json_build_array(ed.box_height, ed.box_length, ed.box_depth) end, 'contents', ed.contents, 'images', ed.images)
              order by ed.released desc nulls last, ed.edition_key)
            from ${gameEditions} ed where ed.game_id = ${games.id}`,
      ),
      baseGame: linkedGame(games.baseGameId, locale),
      series: linkedGame(games.seriesId, locale),
      expansions: cardsOf(sql`tied.base_game_id = ${games.id}`, locale),
      boxes: cardsOf(sql`tied.series_id = ${games.id}`, locale),
    })
    .from(gameTranslations)
    .innerJoin(games, eq(games.id, gameTranslations.gameId))
    .where(and(eq(gameTranslations.locale, locale), eq(gameTranslations.slug, slug)))
    .limit(1);
  if (!found) return undefined;
  const { game, dataUpdatedAt, translations, credits, publishers: publisherRows, terms: termRows, identifiers, eans, baseGame } = found;
  // JSON carries dates as text.
  const links = found.links.map((link) => ({ ...link, publishedAt: link.publishedAt === null ? null : new Date(link.publishedAt) }));

  const translation = translations.find((tr) => tr.locale === locale);
  const termNames = (kind: 'category' | 'mechanic' | 'award') =>
    termRows
      .filter((r) => r.kind === kind)
      .map((r) => r.localName ?? r.name)
      .sort((a, b) => a.localeCompare(b, locale));

  return {
    ...game,
    dataUpdatedAt,
    slugs: slugsByLocale(translations),
    sources: citedSources(game.provenance, identifiers),
    bggRating: bggRatingOf(found.bggRating, identifiers),
    title: translation?.title ?? game.name,
    summary: translation?.summary ?? null,
    designers: credits.filter((c) => c.role === 'designer').map(({ name, slug }) => ({ name, slug })),
    artists: credits.filter((c) => c.role === 'artist').map((c) => c.name),
    publishers: publisherRows,
    mechanics: termNames('mechanic'),
    categories: termNames('category'),
    awards: termNames('award'),
    content: sortContentForLocale(links, locale),
    eans,
    editions: found.editions,
    baseGame,
    expansions: found.expansions.map((e): GameCard => ({ ...e, isExpansion: true, isSeries: false })),
    series: found.series,
    boxes: found.boxes.map((b): GameCard => ({ ...b, isExpansion: false, isSeries: false })),
  };
}

/** The slug of the game whose former address this is: the page of a duplicate joined to it redirects there. */
export async function gameNamedAs(db: Db, locale: Locale, slug: string): Promise<string | undefined> {
  const [row] = await db
    .select({ slug: gameTranslations.slug })
    .from(gameSlugs)
    .innerJoin(gameTranslations, and(eq(gameTranslations.gameId, gameSlugs.gameId), eq(gameTranslations.locale, gameSlugs.locale)))
    .where(and(eq(gameSlugs.locale, locale), eq(gameSlugs.slug, slug)))
    .limit(1);
  return row?.slug;
}

export type Game = NonNullable<Awaited<ReturnType<typeof getGame>>>;

/** One box of a game, newest first on its page; `released` is a `YYYY-MM-DD` day and `box` its sides in millimetres. */
export type GameEdition = {
  editionKey: string;
  ean: string | null;
  title: string;
  publisher: string | null;
  languages: string[];
  format: EditionFormat | null;
  released: string | null;
  box: [number, number, number] | null;
  /** The box's components in French, as the publisher lists them (see `contentsItem` for other languages). */
  contents: string[];
  /** The publisher's visuals of this box (see `gallery`). */
  images: EditionImage[];
};

const kindOrder = ['review', 'video', 'rules', 'playthrough'] as const;
type ContentKind = (typeof kindOrder)[number];

/**
 * Content in the reader's language first, then English, then other languages;
 * within each language, by type, then newest first.
 */
export function sortContentForLocale<T extends { locale: string; kind: ContentKind; publishedAt: Date | null }>(links: T[], locale: Locale): T[] {
  const langRank = (l: string) => (l === locale ? 0 : l === 'en' ? 1 : 2);
  return [...links].sort(
    (a, b) =>
      langRank(a.locale) - langRank(b.locale) ||
      a.locale.localeCompare(b.locale) ||
      kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) ||
      (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
  );
}

/** A game's id in a source; for a catalogue, the publisher who sent it (table `catalogues`); for a publisher's website or a shop, its name and the day it was read. */
type Identifier = {
  source: SourceName;
  externalId: string;
  url: string | null;
  catalogue: { name: string; website: string; receivedAt: string } | null;
  publisherSite: SourceGame['publisherSite'] | null;
  /** Only for a source with several records of the game (see `joinGames`): tells which of them supplied a value. */
  record: SourceGame | null;
};

/** `receivedAt`: the day a catalogue was sent, or a publisher's website or a shop read. `gameUrl`: the game's own page on that website, when known. */
type CitedSource = { source: DataSource; name: string; url: string | null; fields: string[]; receivedAt?: string; gameUrl?: string };

/**
 * Sources of the shown values, in priority order, each with the fields it supplied; public ones link to the game's page
 * there, a publisher (its catalogue or its website) to the game's page on its website, else to the website.
 */
function citedSources(provenance: Record<string, DataSource>, identifiers: Identifier[]): CitedSource[] {
  return byPriority([...new Set(Object.values(provenance))], (source) => source).flatMap((source): CitedSource[] => {
    const fields = Object.keys(provenance).filter((field) => provenance[field] === source);
    if (source === 'ludilist') return [{ source, name: 'Ludilist', url: null, fields }];
    const ids = identifiers.filter((i) => i.source === source);
    const supplier = (field: string) => ids.find((i) => i.record && suppliesField(i.record, field)) ?? ids[0];
    return ids.flatMap((id) =>
      citedRecord(
        source,
        id,
        fields.filter((field) => supplier(field) === id),
      ),
    );
  });
}

/** The citation of one record, for the fields it supplied. */
function citedRecord(source: Exclude<SourceName, 'ludilist'>, id: Identifier, fields: string[]): CitedSource[] {
  if (fields.length === 0) return [];
  if (isCatalogue(source)) {
    const info = id.catalogue;
    const gameUrl = id.url ?? undefined;
    return info ? [{ source, name: info.name, url: gameUrl ?? info.website, fields, receivedAt: info.receivedAt, gameUrl }] : [];
  }
  if (isPublisherSite(source) || isShop(source)) {
    return id.publisherSite && id.url
      ? [{ source, name: id.publisherSite.name, url: id.url, fields, receivedAt: id.publisherSite.readAt, gameUrl: id.url }]
      : [];
  }
  return [{ source, name: PUBLIC_SOURCES[source].name, url: PUBLIC_SOURCES[source].url(id.externalId), fields }];
}

/** BGG's rating, votes and rank, with the game's BGG page that must be linked wherever they are shown. */
function bggRatingOf(rating: { rank: number | null; average: number | null; usersRated: number | null } | null, identifiers: Identifier[]) {
  const id = identifiers.find((i) => i.source === 'bgg');
  return rating && id ? { ...rating, url: PUBLIC_SOURCES.bgg.url(id.externalId) } : null;
}

/** Every game has one translation row per open language, so every locale has a slug. */
const slugsByLocale = (rows: { locale: string; slug: string }[]) =>
  Object.fromEntries(locales.map((l) => [l, rows.find((r) => r.locale === l)!.slug])) as Record<Locale, string>;

/** Slugs in every language and date of the last change of every indexable game, for the sitemap. */
export async function listGameSlugs(db: Db, limit: number, offset: number) {
  const page = await db
    .select({ id: games.id, changedAt: games.changedAt })
    .from(games)
    .where(indexableGames)
    .orderBy(asc(games.id))
    .limit(limit)
    .offset(offset);
  if (page.length === 0) return [];
  const rows = await db
    .select({ gameId: gameTranslations.gameId, locale: gameTranslations.locale, slug: gameTranslations.slug })
    .from(gameTranslations)
    .where(
      inArray(
        gameTranslations.gameId,
        page.map((g) => g.id),
      ),
    );
  const byGame = Map.groupBy(rows, (r) => r.gameId);
  return page.map((g) => ({ slugs: slugsByLocale(byGame.get(g.id)!), changedAt: g.changedAt }));
}

/** When the sources were last read: each import rewrites the fetch date of every record it reads. Null before the first import. */
export async function dataUpdatedAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ at: max(sourceRecords.fetchedAt) }).from(sourceRecords);
  return row?.at ?? null;
}
