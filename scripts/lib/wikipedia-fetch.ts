import type { Wiki } from '../../src/lib/wikipedia/infobox';
import type { Article } from '../../src/lib/wikipedia/parse';
import { DELAY_MS, getJson, wait, type Options } from './wikidata-fetch';

const BATCH_SIZE = 50; // maximum number of titles per query call

/** An article with its lead image, when that image is free: a file name on Wikimedia Commons, or on that Wikipedia. */
export type IllustratedArticle = Article & { imageFile: string | null };

type Page = {
  pageid?: number;
  title: string;
  pageprops?: { page_image_free?: string };
  revisions?: { slots: { main: { content: string } } }[];
};

/**
 * Lead sections of these articles (title to Wikidata item), 50 per call with a pause between calls.
 * Redirects are not followed: they may lead to another game, or to a series.
 */
export async function fetchArticles(wiki: Wiki, items: ReadonlyMap<string, string>, options: Options = {}): Promise<IllustratedArticle[]> {
  const { sleep = wait } = options;
  const titles = [...items.keys()];
  const articles: IllustratedArticle[] = [];
  for (let i = 0; i < titles.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(DELAY_MS);
    const url = new URL(`https://${wiki}.wikipedia.org/w/api.php`);
    url.search = new URLSearchParams({
      action: 'query',
      titles: titles.slice(i, i + BATCH_SIZE).join('|'),
      prop: 'revisions|pageprops',
      rvprop: 'content',
      rvslots: 'main',
      rvsection: '0',
      ppprop: 'page_image_free',
      format: 'json',
      formatversion: '2',
      maxlag: '5',
    }).toString();
    const body = (await getJson(url, options)) as { query: { pages: Page[] } };
    for (const { pageid, title, pageprops, revisions } of body.query.pages) {
      const item = items.get(title);
      const wikitext = revisions?.[0]?.slots.main.content;
      if (pageid && item && wikitext !== undefined)
        articles.push({ pageId: pageid, title, wiki, item, wikitext, imageFile: pageprops?.page_image_free?.replaceAll('_', ' ') ?? null });
    }
  }
  return articles;
}

/** Images illustrating several games, such as a deck of cards: they show none of them in particular. */
export function sharedImages(articles: IllustratedArticle[]): Set<string> {
  const itemsOf = Map.groupBy(
    articles.filter((a) => a.imageFile !== null),
    (a) => a.imageFile!,
  );
  return new Set([...itemsOf].flatMap(([file, users]) => (new Set(users.map((u) => u.item)).size > 1 ? [file] : [])));
}

type LinkedPage = { title: string; pageprops?: { wikibase_item?: string } };
type Hop = { from: string; to: string };

/**
 * The Wikidata item of each linked article, 50 titles per call with a pause between calls. Redirects are followed:
 * whether the item matches the name linked is checked afterwards (`publisherRef`). Titles without an item are left out.
 */
export async function fetchLinkedItems(wiki: Wiki, titles: string[], options: Options = {}): Promise<Map<string, string>> {
  const { sleep = wait } = options;
  const items = new Map<string, string>();
  for (let i = 0; i < titles.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(DELAY_MS);
    const batch = titles.slice(i, i + BATCH_SIZE);
    const url = new URL(`https://${wiki}.wikipedia.org/w/api.php`);
    url.search = new URLSearchParams({
      action: 'query',
      titles: batch.join('|'),
      prop: 'pageprops',
      ppprop: 'wikibase_item',
      redirects: '1',
      format: 'json',
      formatversion: '2',
      maxlag: '5',
    }).toString();
    const { query } = (await getJson(url, options)) as { query: { pages: LinkedPage[]; normalized?: Hop[]; redirects?: Hop[] } };
    const hop = (title: string, hops: Hop[] = []) => hops.find((h) => h.from === title)?.to ?? title;
    const itemOf = new Map(query.pages.flatMap((p) => (p.pageprops?.wikibase_item ? [[p.title, p.pageprops.wikibase_item] as const] : [])));
    for (const title of batch) {
      const item = itemOf.get(hop(hop(title, query.normalized), query.redirects));
      if (item) items.set(title, item);
    }
  }
  return items;
}
