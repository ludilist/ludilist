import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { locales, paths, type Locale } from '../../src/i18n/locales';
import { countCreditPages } from '../../src/lib/credits';
import type { Db } from '../../src/lib/db/client';
import { gamePeople, gamePublishers, games, gameTranslations, people, publishers } from '../../src/lib/db/schema';
import { indexableGames, PAGE_SIZE } from '../../src/lib/games';
import { SITEMAP_CHUNK } from '../../src/lib/sitemap';

/** Pages 1 to the last of a list of `total` items; an empty list still has its first page. */
const pageNumbers = (total: number) => Array.from({ length: Math.max(1, Math.ceil(total / PAGE_SIZE)) }, (_, i) => i + 1);

/**
 * The canonical path of every page the site renders, `noindex` ones included, with `?page=N` for a list's pages
 * after the first; then robots.txt and the sitemaps. Each page's existence rule is the one its route applies:
 * a game page per translation (`getGame`), a designer page per person with a designed game (`getDesigner`), a
 * publisher page per publisher with a game (`getPublisher`), as many list pages as their count fills (`listGames`
 * for the games list, the credit's own count for a designer or publisher). A row with an empty slug has no page
 * (`/fr/auteurs/` is not one) and is left out. One query per kind.
 */
export async function listPageAddresses(db: Db): Promise<string[]> {
  const open = and(inArray(gameTranslations.locale, [...locales]), ne(gameTranslations.slug, ''));
  const [translations, designers, publisherRows, [{ indexable }], creditPages] = await Promise.all([
    db
      .select({ locale: gameTranslations.locale, slug: gameTranslations.slug })
      .from(gameTranslations)
      .innerJoin(games, eq(games.id, gameTranslations.gameId))
      .where(open)
      .orderBy(gameTranslations.gameId),
    db
      .select({ slug: people.slug, total: count() })
      .from(people)
      .innerJoin(gamePeople, eq(gamePeople.personId, people.id))
      .innerJoin(games, eq(games.id, gamePeople.gameId))
      .where(and(eq(gamePeople.role, 'designer'), ne(people.slug, '')))
      .groupBy(people.id)
      .orderBy(people.id),
    db
      .select({ slug: publishers.slug, total: count() })
      .from(publishers)
      .innerJoin(gamePublishers, eq(gamePublishers.publisherId, publishers.id))
      .innerJoin(games, eq(games.id, gamePublishers.gameId))
      .where(ne(publishers.slug, ''))
      .groupBy(publishers.id)
      .orderBy(publishers.id),
    db.select({ indexable: count() }).from(games).where(indexableGames),
    countCreditPages(db),
  ]);

  const gameSlugs = Map.groupBy(translations, (t) => t.locale as Locale);
  const addresses = locales.flatMap((l) => {
    const slugs = gameSlugs.get(l) ?? [];
    return [
      paths.home(l),
      ...pageNumbers(slugs.length).map((n) => paths.games(l, n)),
      paths.sources(l),
      paths.legal(l),
      ...slugs.map((g) => paths.game(l, g.slug)),
      ...designers.flatMap((d) => pageNumbers(d.total).map((n) => paths.designer(l, d.slug, n))),
      ...publisherRows.flatMap((p) => pageNumbers(p.total).map((n) => paths.publisher(l, p.slug, n))),
    ];
  });

  // The same files as the sitemap index (src/pages/sitemap.xml.ts).
  const gameFiles = Math.max(1, Math.ceil(indexable / SITEMAP_CHUNK));
  const creditFiles = Math.ceil(creditPages / SITEMAP_CHUNK);
  return [
    ...addresses,
    '/robots.txt',
    '/sitemap.xml',
    '/sitemaps/pages.xml',
    ...Array.from({ length: gameFiles }, (_, i) => `/sitemaps/games-${i + 1}.xml`),
    ...Array.from({ length: creditFiles }, (_, i) => `/sitemaps/credits-${i + 1}.xml`),
  ];
}
