import { and, eq, isNull, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Locale } from '../i18n/locales';
import type { Db } from './db/client';
import { gamePeople, gamePublishers, games, people, publisherNames, publishers } from './db/schema';
import { designedBy, indexableGames, publishedBy } from './games';
import type { ImageCredit } from './sources';

/**
 * Designer and publisher pages. A page is offered to search engines from this many publishable games:
 * with a single game it says no more than that game's page.
 */
export const MIN_INDEXED_GAMES = 2;
const RELATED_LIMIT = 12;

export type CreditKind = 'designer' | 'publisher';

export type Credit = {
  id: number;
  slug: string;
  name: string;
  /** Games credited to them. */
  total: number;
  firstYear: number | null;
  lastYear: number | null;
  indexable: boolean;
  /** Co-designers of a designer, designers of a publisher; most shared games first. */
  related: { slug: string; name: string; games: number }[];
};

type Summary = { total: number; firstYear: number | null; lastYear: number | null; indexed: number };

/**
 * A subquery selected as a column. Drizzle drops the table from the columns at the top of a select's SQL when the query
 * reads a single table, which makes them ambiguous here; nested one level down, they keep it.
 */
const subquery = <T>(query: SQL) => sql<T>`(${query})`;

/** Games that make a credit page worth indexing: an expansion adds to its base game rather than to the credit. */
const indexableBaseGames = and(indexableGames, isNull(games.baseGameId));

/** Count, years and indexable count of the games matching `credited`, as one JSON value of the enclosing query. */
const summaryOf = (credited: SQL) =>
  subquery<Summary>(sql`select json_build_object('total', count(*), 'firstYear', min(${games.yearPublished}), 'lastYear', max(${games.yearPublished}),
    'indexed', count(*) filter (where ${indexableBaseGames})) from ${games} where ${credited}`);

/** When the latest of the games matching `credited` changed: the date of the credit's page. */
const latestChangeOf = (credited: SQL) => sql<Date | null>`(select max(${games.changedAt}) from ${games} where ${credited})`.mapWith(games.changedAt);

const factsOf = ({ total, firstYear, lastYear, indexed }: Summary) => ({ total, firstYear, lastYear, indexable: indexed >= MIN_INDEXED_GAMES });

/**
 * Designers of the games matching `credited`, other than `except` (a column of the enclosing query), most shared games
 * first, as one JSON array of the enclosing query.
 */
const designersOf = (credited: SQL, except?: AnyColumn) =>
  subquery<
    Credit['related']
  >(sql`select coalesce(json_agg(json_build_object('slug', d.slug, 'name', d.name, 'games', d.games) order by d.games desc, d.name), '[]'::json)
    from (
      select ${people.slug} as slug, ${people.name} as name, count(*) as games
      from ${gamePeople}
      join ${people} on ${people.id} = ${gamePeople.personId}
      join ${games} on ${games.id} = ${gamePeople.gameId}
      where ${gamePeople.role} = 'designer' and ${credited} ${except ? sql`and ${people.id} <> ${except}` : sql``}
      group by ${people.id}
      order by count(*) desc, ${people.name}
      limit ${RELATED_LIMIT}
    ) d`);

const person = alias(people, 'person');

/**
 * A designer's page, or nothing when the person designed no game (an illustrator only, or an unknown slug).
 * One query reads it, with the date its games last changed.
 */
export async function getDesigner(
  db: Db,
  slug: string,
): Promise<(Credit & { wikidataId: string | null; artistTotal: number; changedAt: Date | null }) | undefined> {
  const [row] = await db
    .select({
      id: person.id,
      slug: person.slug,
      name: person.name,
      wikidataId: person.wikidataId,
      designed: summaryOf(designedBy(person.id)),
      illustrated: summaryOf(designedBy(person.id, 'artist')),
      related: designersOf(designedBy(person.id), person.id),
      changedAt: latestChangeOf(designedBy(person.id)),
    })
    .from(person)
    .where(eq(person.slug, slug))
    .limit(1);
  if (!row || row.designed.total === 0) return undefined;
  const { designed, illustrated, ...rest } = row;
  return { ...rest, ...factsOf(designed), artistTotal: illustrated.total };
}

/** What Wikidata says of a publisher and its former names, shown on its page; its group links to the group's page when Ludilist has one. */
export type PublisherFacts = {
  wikidataId: string | null;
  country: string | null;
  founded: number | null;
  dissolved: number | null;
  website: string | null;
  parent: { slug: string; name: string } | null;
  wikipedia: Partial<Record<Locale, string>>;
  logoUrl: string | null;
  logoCredit: ImageCredit | null;
  /** Names it had before, from Ludilist's list of renames; null when it is not in the list. */
  formerNames: string[] | null;
};

const parents = alias(publishers, 'parents');

/** A publisher's page, or nothing when it published no game. One query reads it, with the date its games last changed. */
export async function getPublisher(db: Db, slug: string): Promise<(Credit & PublisherFacts & { changedAt: Date | null }) | undefined> {
  const [row] = await db
    .select({
      id: publishers.id,
      slug: publishers.slug,
      name: publishers.name,
      wikidataId: publishers.wikidataId,
      country: publishers.country,
      founded: publishers.founded,
      dissolved: publishers.dissolved,
      website: publishers.website,
      wikipedia: publishers.wikipedia,
      logoUrl: publishers.logoUrl,
      logoCredit: publishers.logoCredit,
      formerNames: publishers.formerNames,
      parentSlug: parents.slug,
      parentName: parents.name,
      published: summaryOf(publishedBy(publishers.id)),
      related: designersOf(publishedBy(publishers.id)),
      changedAt: latestChangeOf(publishedBy(publishers.id)),
    })
    .from(publishers)
    // A group is linked only when its page exists: with at least one game.
    .leftJoin(
      parents,
      and(eq(parents.id, publishers.parentId), sql`exists (select 1 from ${gamePublishers} where ${gamePublishers.publisherId} = ${parents.id})`),
    )
    .where(eq(publishers.slug, slug))
    .limit(1);
  if (!row || row.published.total === 0) return undefined;
  const { parentSlug, parentName, wikipedia, published, ...publisher } = row;
  const parent = parentSlug && parentName ? { slug: parentSlug, name: parentName } : null;
  return { ...publisher, ...factsOf(published), parent, wikipedia: wikipedia ?? {} };
}

/** The slug of the publisher also known under this one: the page of a duplicate folded into it redirects there. */
export async function publisherNamedAs(db: Db, slug: string): Promise<string | undefined> {
  const [row] = await db
    .select({ slug: publishers.slug })
    .from(publisherNames)
    .innerJoin(publishers, eq(publishers.id, publisherNames.publisherId))
    .where(eq(publisherNames.slug, slug))
    .limit(1);
  return row?.slug;
}

/** Designer and publisher pages offered to search engines, as rows (kind, rank, id, slug). */
const indexedCredits = sql`
  select 'designer' as kind, 0 as rank, ${people.id} as id, ${people.slug} as slug
  from ${people}
  join ${gamePeople} on ${gamePeople.personId} = ${people.id} and ${gamePeople.role} = 'designer'
  join ${games} on ${games.id} = ${gamePeople.gameId}
  where ${indexableBaseGames}
  group by ${people.id}
  having count(*) >= ${MIN_INDEXED_GAMES}
  union all
  select 'publisher', 1, ${publishers.id}, ${publishers.slug}
  from ${publishers}
  join ${gamePublishers} on ${gamePublishers.publisherId} = ${publishers.id}
  join ${games} on ${games.id} = ${gamePublishers.gameId}
  where ${indexableBaseGames}
  group by ${publishers.id}
  having count(*) >= ${MIN_INDEXED_GAMES}`;

/** Designer and publisher pages offered to search engines, designers first, for the sitemaps. */
export async function listCreditSlugs(db: Db, limit: number, offset: number): Promise<{ kind: CreditKind; slug: string }[]> {
  const result = await db.execute<{ kind: CreditKind; slug: string }>(
    sql`select kind, slug from (${indexedCredits}) credits order by rank, id limit ${limit} offset ${offset}`,
  );
  return result.rows.map(({ kind, slug }) => ({ kind, slug }));
}

export async function countCreditPages(db: Db): Promise<number> {
  const result = await db.execute<{ total: string }>(sql`select count(*) as total from (${indexedCredits}) credits`);
  return Number(result.rows[0]!.total);
}
