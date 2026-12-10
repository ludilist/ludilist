/**
 * Completes the games imported from Wikidata with the infobox facts and the free lead image of their
 * German, English and French Wikipedia articles. Creates no game: it only adds records to known ones.
 *
 * Usage: pnpm import:wikipedia [--limit 200]
 *
 * Calls are sequential with a pause, identified by a User-Agent, and back off when Wikimedia is overloaded.
 * Only facts are kept, never an article's text. Each record goes through the shared pipeline (store, link, merge),
 * except a record fetched unchanged: only its dates move, so that a run writes little to the database.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { asc, eq } from 'drizzle-orm';
import { gameIdentifiers } from '../src/lib/db/schema';
import { gameInfobox, WIKIS } from '../src/lib/wikipedia/infobox';
import { publisherIds, toPublisherItem, type PublisherItem } from '../src/lib/wikidata/parse';
import { infoboxCompanies, showsGame, termLabels, toSourceGame, type TermAliases } from '../src/lib/wikipedia/parse';
import { publisherRef } from '../src/lib/wikipedia/publishers';
import type { DataSource } from '../src/lib/sources';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { foldPublishers } from './lib/publishers';
import { isUnchanged, loadLinkedRecords, saveSourceGame, touchRecords } from './lib/upsert';
import { fetchEntities } from './lib/wikidata-fetch';
import { fetchImages } from './lib/wikimedia-images-fetch';
import { fetchArticles, fetchLinkedItems, sharedImages, type IllustratedArticle } from './lib/wikipedia-fetch';

const aliases = JSON.parse(readFileSync('data/term-aliases.json', 'utf8')) as TermAliases;

const { values } = parseArgs({ options: { limit: { type: 'string' } } });
const limit = values.limit ? Number(values.limit) : Number.MAX_SAFE_INTEGER;

const { db, close } = openDb();
let saved = 0;
let unchanged = 0;
let notMerged = 0;
let failed = 0;
let unknownTerms = 0;
try {
  const games = await db
    .select({ item: gameIdentifiers.externalId })
    .from(gameIdentifiers)
    .where(eq(gameIdentifiers.source, 'wikidata'))
    .orderBy(asc(gameIdentifiers.gameId))
    .limit(limit);
  const entities = await fetchEntities(games.map((g) => g.item));
  log.info({ games: games.length, entities: entities.size }, 'Articles looked up on Wikidata');

  const articles: IllustratedArticle[] = [];
  for (const wiki of WIKIS) {
    const items = new Map(
      [...entities.values()].flatMap((e): [string, string][] => (e.sitelinks?.[`${wiki}wiki`] ? [[e.sitelinks[`${wiki}wiki`]!.title, e.id]] : [])),
    );
    const found = await fetchArticles(wiki, items);
    articles.push(...found);
    log.info({ wiki, articles: found.length, infoboxes: found.filter((a) => gameInfobox(a.wikitext, wiki)).length }, 'Articles read');
  }

  const shared = sharedImages(articles);
  const imageOf = (a: IllustratedArticle) => (a.imageFile && !shared.has(a.imageFile) && showsGame(a, a.imageFile) ? a.imageFile : null);
  const images = await fetchImages([...new Set(articles.flatMap((a) => imageOf(a) ?? []))]);
  log.info({ images: images.size, sharedImages: shared.size }, 'Images read');

  // Publishers: the items their links lead to, and the game's own publishers on Wikidata, checked by `publisherRef`.
  const linkedItems = new Map<string, string>();
  for (const wiki of WIKIS) {
    const links = new Set(articles.filter((a) => a.wiki === wiki).flatMap((a) => infoboxCompanies(a).flatMap((c) => c.link ?? [])));
    for (const [title, item] of await fetchLinkedItems(wiki, [...links])) linkedItems.set(`${wiki}:${title}`, item);
  }
  const publisherItems = new Map<string, PublisherItem>();
  const wanted = new Set([...linkedItems.values(), ...[...entities.values()].flatMap(publisherIds)]);
  for (const entity of (await fetchEntities([...wanted])).values()) {
    const item = toPublisherItem(entity);
    if (item) publisherItems.set(item.id, item);
  }
  log.info({ links: linkedItems.size, publishers: publisherItems.size }, 'Publishers looked up');

  const stored = await loadLinkedRecords(
    db,
    WIKIS.map((wiki) => `wikipedia-${wiki}` as const),
  );
  const touched = new Map<DataSource, string[]>();
  for (const article of articles) {
    const gamePublishers = publisherIds(entities.get(article.item)!).flatMap((id) => publisherItems.get(id) ?? []);
    const publisher = (company: { name: string; link: string | null }) => {
      const item = company.link ? linkedItems.get(`${article.wiki}:${company.link}`) : undefined;
      return publisherRef(company, item ? publisherItems.get(item) : undefined, gamePublishers);
    };
    const box = gameInfobox(article.wikitext, article.wiki);
    if (box) {
      const known = aliases[article.wiki];
      unknownTerms += termLabels(box, article.wiki, 'mechanics').filter((l) => !known.mechanic[l] && !known.category[l]).length;
    }
    const file = imageOf(article);
    const record = toSourceGame(article, aliases, file ? images.get(file) : undefined, publisher);
    if (isUnchanged(stored.get(`${record.source}:${record.externalId}`), record)) {
      touched.set(record.source, [...(touched.get(record.source) ?? []), record.externalId]);
      continue;
    }
    // One failing game must not lose the others: it will be retried on the next import.
    try {
      if ((await saveSourceGame(db, record)) === null) notMerged++;
      else saved++;
    } catch (err) {
      failed++;
      log.error({ err, wiki: article.wiki, pageId: article.pageId }, 'Game not saved');
    }
  }
  for (const [source, ids] of touched) {
    await touchRecords(db, source, ids);
    unchanged += ids.length;
  }
  log.info({ folded: await foldPublishers(db) }, 'Publishers folded');
} finally {
  await close();
}
log.info({ unchanged, saved, notMerged, failed, unknownTerms }, 'Import finished');
if (failed > 0) process.exitCode = 1;
