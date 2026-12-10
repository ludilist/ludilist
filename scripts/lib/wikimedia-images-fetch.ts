import { toCommonsImage, toCoverImage, type FilePage, type WikimediaImage } from '../../src/lib/wikimedia-images';
import { DELAY_MS, getJson, wait, type Options } from './wikidata-fetch';

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php';
const BATCH_SIZE = 50; // maximum number of titles per query call
// Widths from Wikimedia's standard thumbnail steps, which are already cached: the game page frame and the list entry.
const PAGE_WIDTH = '500';
const LIST_WIDTH = '120';

type QueryBody<P> = { query: { pages: P[]; normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[] } };

/** A `query` call, its pages found back by the titles asked for, through Wikimedia's normalization and redirects. */
async function query<P extends { title: string; missing?: boolean }>(
  api: string,
  titles: string[],
  params: Record<string, string>,
  options: Options,
): Promise<Map<string, P>> {
  const url = new URL(api);
  url.search = new URLSearchParams({ action: 'query', titles: titles.join('|'), format: 'json', formatversion: '2', maxlag: '5', ...params }).toString();
  const body = (await getJson(url, options)) as QueryBody<P>;
  const byTitle = new Map(body.query.pages.map((p) => [p.title, p]));
  const renamed = new Map([...(body.query.normalized ?? []), ...(body.query.redirects ?? [])].map((n) => [n.from, n.to]));
  const resolve = (title: string) => {
    const normalized = renamed.get(title) ?? title;
    return renamed.get(normalized) ?? normalized;
  };
  return new Map(
    titles.flatMap((t) => {
      const page = byTitle.get(resolve(t));
      return page && !page.missing ? [[t, page]] : [];
    }),
  );
}

/** Page-sized then list-sized thumbnails of these files (`Catan.jpg`, without `File:`), turned into images by `toImage`. */
async function imagesOf(
  api: string,
  files: string[],
  metadata: Record<string, string>,
  toImage: (page: FilePage | undefined, thumbnail: FilePage | undefined) => WikimediaImage | null,
  options: Options,
): Promise<Map<string, WikimediaImage>> {
  const { sleep = wait } = options;
  const titles = files.map((f) => `File:${f}`);
  const pages = await query<FilePage>(api, titles, { prop: 'imageinfo', iiprop: 'url', iiurlwidth: PAGE_WIDTH, ...metadata }, options);
  await sleep(DELAY_MS);
  const thumbnails = await query<FilePage>(api, titles, { prop: 'imageinfo', iiprop: 'url', iiurlwidth: LIST_WIDTH }, options);
  return new Map(
    files.flatMap((f) => {
      const image = toImage(pages.get(`File:${f}`), thumbnails.get(`File:${f}`));
      return image ? [[f, image]] : [];
    }),
  );
}

/**
 * Thumbnails and credits of these Commons files, 50 per call with a pause between calls, as for Wikidata.
 * Files that are missing, or whose license is not stated, are left out.
 */
export async function fetchImages(files: string[], options: Options = {}): Promise<Map<string, WikimediaImage>> {
  const { sleep = wait } = options;
  const images = new Map<string, WikimediaImage>();
  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(DELAY_MS);
    const metadata = { iiprop: 'url|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl' };
    for (const [file, image] of await imagesOf(COMMONS_API, files.slice(i, i + BATCH_SIZE), metadata, toCommonsImage, options)) images.set(file, image);
  }
  return images;
}

/**
 * The box of each game, by English Wikipedia article title: the article's lead image when it is non-free
 * (`page_image`, which Wikipedia sets only then), since free lead images are photos already found on Commons.
 */
export async function fetchCovers(articles: string[], options: Options = {}): Promise<Map<string, WikimediaImage>> {
  const { sleep = wait } = options;
  const covers = new Map<string, WikimediaImage>();
  for (let i = 0; i < articles.length; i += BATCH_SIZE) {
    if (i > 0) await sleep(DELAY_MS);
    const batch = articles.slice(i, i + BATCH_SIZE);
    const pages = await query<{ title: string; missing?: boolean; pageprops?: { page_image?: string } }>(
      WIKIPEDIA_API,
      batch,
      { prop: 'pageprops', ppprop: 'page_image', redirects: '1' },
      options,
    );
    const fileOf = new Map(batch.flatMap((a) => (pages.get(a)?.pageprops?.page_image ? [[a, pages.get(a)!.pageprops!.page_image!]] : [])));
    if (fileOf.size === 0) continue;
    await sleep(DELAY_MS);
    const images = await imagesOf(WIKIPEDIA_API, [...new Set(fileOf.values())], {}, toCoverImage, options);
    for (const [article, file] of fileOf) {
      const image = images.get(file);
      if (image) covers.set(article, image);
    }
  }
  return covers;
}
