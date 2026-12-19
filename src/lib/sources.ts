import type { Locale } from '../i18n/locales';
import type { Wiki } from './wikipedia/infobox';

/** A publisher's own catalogue, loaded by a private connector: one source per publisher. */
export type CatalogueSource = `catalogue-${string}`;

/** A publisher's own website, read for its games' images only by a private connector: one source per publisher. */
export type SiteSource = `site-${string}`;

/** A shop, whose page of a game gives its box when no other source has an image, by a private connector: one source per shop. */
export type ShopSource = `shop-${string}`;

/**
 * Where a game record comes from. `ludilist` holds the facts Ludilist checked by hand against publishers
 * (`ludilist-games.json` in the private data), `bgg` BoardGameGeek's game (loaded by a private connector),
 * `wikipedia-*` the infobox of the game's article in that language, `catalogue-*` the file a publisher sent,
 * `site-*` the images on a publisher's website, and `shop-*` the box on a shop's page.
 */
export type DataSource = 'wikidata' | 'ludilist' | 'bgg' | CatalogueSource | SiteSource | ShopSource | `wikipedia-${Wiki}`;

/** A namespace of game ids: the BGG id names a game in `bgg`, also when Wikidata gives it. */
export type SourceName = DataSource;

export const isCatalogue = (source: string): source is CatalogueSource => source.startsWith('catalogue-');
export const isPublisherSite = (source: string): source is SiteSource => source.startsWith('site-');
export const isShop = (source: string): source is ShopSource => source.startsWith('shop-');

/**
 * Highest priority first: for each field, the merged game takes the value of the first source that has one.
 * Ludilist's facts come first, as each was checked by hand and cites where; then BoardGameGeek, the most complete;
 * `catalogue` stands for every publisher catalogue. German infoboxes are the most complete and regular; the French publisher field prefers the French edition's.
 */
const SOURCE_PRIORITY = ['ludilist', 'bgg', 'wikidata', 'catalogue', 'wikipedia-de', 'wikipedia-en', 'wikipedia-fr'] as const;

/**
 * What is printed on the box, and the box itself: the publisher's catalogue wins over every other source for these fact
 * groups (its image is the publisher's own visual).
 */
const CATALOGUE_FIRST: ReadonlySet<string> = new Set(['players', 'playtime', 'minAge', 'image']);

/** Rank of a source for a merged field (lower wins); without a field, its rank in the general order. */
export function sourceRank(source: DataSource, field?: string): number {
  // A Ludilist entry's name only labels it in the file: the game's name comes from the other sources.
  if (source === 'ludilist' && field === 'name') return SOURCE_PRIORITY.length;
  // A publisher's website only gives images: after its catalogue's, before every other source's.
  if (isPublisherSite(source)) return field === 'image' ? -0.5 : SOURCE_PRIORITY.length + 1;
  // A shop only gives the box of a game that has no other image.
  if (isShop(source)) return SOURCE_PRIORITY.length + 2;
  if (!isCatalogue(source)) return SOURCE_PRIORITY.indexOf(source);
  return field !== undefined && CATALOGUE_FIRST.has(field) ? -1 : SOURCE_PRIORITY.indexOf('catalogue');
}

/** Sorts sources, or records by their source, highest priority first for a field; ties by name, so the order never depends on input order. */
export function byPriority<T>(items: readonly T[], sourceOf: (item: T) => DataSource, field?: string): T[] {
  return [...items].sort((a, b) => sourceRank(sourceOf(a), field) - sourceRank(sourceOf(b), field) || sourceOf(a).localeCompare(sourceOf(b)));
}

/** Name and page of a game in each public source, to cite where shown values come from. */
export const PUBLIC_SOURCES = {
  bgg: { name: 'BoardGameGeek', url: (id: string) => `https://boardgamegeek.com/boardgame/${id}` },
  wikidata: { name: 'Wikidata', url: (id: string) => `https://www.wikidata.org/wiki/${id}` },
  // Page ids: unlike titles, they survive a renamed article.
  'wikipedia-de': { name: 'Wikipedia (DE)', url: (id: string) => `https://de.wikipedia.org/?curid=${id}` },
  'wikipedia-en': { name: 'Wikipedia (EN)', url: (id: string) => `https://en.wikipedia.org/?curid=${id}` },
  'wikipedia-fr': { name: 'Wikipedia (FR)', url: (id: string) => `https://fr.wikipedia.org/?curid=${id}` },
} satisfies Partial<Record<DataSource, { name: string; url: (externalId: string) => string }>>;

/**
 * A designer, artist, publisher or term; without a BGG id when the source does not know it.
 * A publisher tied to its Wikidata item carries that item and its Wikidata name, and `writtenAs` keeps
 * the name the source gave when it differs.
 */
export type NamedRef = { name: string; bggId?: number | null; wikidata?: string; writtenAs?: string };

/** A source's own rating: never merged with another source's, shown with its source. */
export type SourceRating = {
  rank: number | null;
  average: number | null;
  bayesAverage: number | null;
  usersRated: number | null;
  weight: number | null;
};

/**
 * Who to credit for an image, shown under it. A Commons image is free: its author and license, as the license asks.
 * A Wikipedia image is a game box, whose rights belong to its publisher or illustrator: shown credited and removed on request.
 */
export type ImageCredit =
  | {
      from: 'commons';
      author: string | null;
      license: string;
      licenseUrl: string | null;
      /** The file's page on Wikimedia Commons, which states its full author, source and license. */
      pageUrl: string;
    }
  | {
      from: 'wikipedia';
      /** The file's page on the English Wikipedia, which states where the box comes from. */
      pageUrl: string;
    }
  | {
      /** A publisher's own visual, shown with its consent and credited to it. */
      from: 'publisher';
      name: string;
      /** The game's page on the publisher's website, else the website. */
      pageUrl: string | null;
      /** Set when that page is a shop's, which shows the box but cannot license it. */
      fromShop?: true;
    };

/** What a publisher's image shows, in the order the gallery shows them. */
export const IMAGE_TAGS = ['box-front', 'box-3d', 'box-back', 'contents', 'in-play'] as const;
export type ImageTag = (typeof IMAGE_TAGS)[number];

/** One of an edition's or a game's images, hosted by Ludilist: a WebP at most 1200 px wide, its 640 px copy for phones and its 160 px thumbnail. */
export type EditionImage = {
  tag: ImageTag;
  url: string;
  mediumUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  /** The box shown is known to be the publisher's current one, not the edition the game's year refers to. */
  otherEdition?: true;
  /** The box's language, when it is that of a translation by another publisher than the game's first. */
  language?: string;
};

/** A box format other than the standard one; null on an edition means the standard box. */
export type EditionFormat = 'mini' | 'giant' | 'xl' | 'deluxe' | 'travel';
export const EDITION_FORMATS: readonly EditionFormat[] = ['mini', 'giant', 'xl', 'deluxe', 'travel'];

/**
 * One box of a game: a language version, a format (Mini, Géant…) or a reprint.
 * `editionKey` identifies it within its game: its barcode when it has one, otherwise a slug of its title.
 * `released` is that box's release (never the game's year); `box` is its height, length and depth in millimetres.
 */
export type SourceEdition = {
  editionKey: string;
  ean?: string;
  title: string;
  publisher?: string;
  languages: string[];
  format?: EditionFormat;
  released?: string;
  box?: [number, number, number];
  /** The box's components as the publisher lists them, in French ("66 cartes"). */
  contents?: string[];
  /** The publisher's visuals of this box, given with its consent, in no particular order. */
  images?: EditionImage[];
};

/** One game as described by one source, normalized. Stored as is in `source_records.payload`. */
export type SourceGame = {
  source: DataSource;
  externalId: string;
  /** Primary name as published (often the original name). */
  name: string;
  titles: Partial<Record<Locale, string>>;
  yearPublished: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytime: number | null;
  maxPlaytime: number | null;
  minAge: number | null;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  /** Credit of the image, when its license asks for one: only images from Wikimedia Commons have it. */
  imageCredit: ImageCredit | null;
  designers: NamedRef[];
  artists: NamedRef[];
  publishers: NamedRef[];
  mechanics: NamedRef[];
  categories: NamedRef[];
  /** Prizes the game won, under their own name in every language. Only Wikidata lists them. */
  awards: NamedRef[];
  rating: SourceRating | null;
  /** How widely known the game is: number of Wikipedia and other Wikimedia pages about it. Only Wikidata knows it. */
  notability: number | null;
  /** Ids of the same game in other sources, as stated by this source (Wikidata's BGG id, for example). */
  crossIds: Partial<Record<SourceName, string>>;
  /** Barcodes of the game's editions, as a publisher catalogue lists them (one per reprint). */
  eans?: string[];
  /** The boxes of the game this source lists, one per edition key. */
  editions?: SourceEdition[];
  /** Wikidata item of the base game, when this is an expansion (Wikidata P8646, or a catalogue's `expansion` line). */
  expansionOf?: string;
  /** The game's own page on this source's website, when it is not built from `externalId` (a publisher catalogue's). */
  url?: string;
  /** The publisher's visuals of the game itself, when the source does not tell its editions apart (a publisher's website). */
  images?: EditionImage[];
  /** The publisher, or the shop, whose website gave the images, and the day it was read (`YYYY-MM-DD`). */
  publisherSite?: { name: string; readAt: string };
};

/** Fields taken together from one source, so a range never mixes two sources. */
export const FACT_GROUPS = {
  name: ['name'],
  yearPublished: ['yearPublished'],
  players: ['minPlayers', 'maxPlayers'],
  playtime: ['minPlaytime', 'maxPlaytime'],
  minAge: ['minAge'],
  image: ['imageUrl', 'thumbnailUrl', 'imageCredit'],
  notability: ['notability'],
  baseGame: ['expansionOf'],
} as const satisfies Record<string, readonly (keyof SourceGame)[]>;

/** Lists taken whole from one source. */
export const LISTS = ['designers', 'artists', 'publishers', 'mechanics', 'categories', 'awards'] as const;

/** Whether this record supplies a merged field, named as in `games.provenance`: a fact group, a list, or `title.<locale>`. */
export function suppliesField(record: SourceGame, field: string): boolean {
  if (field.startsWith('title.')) return Boolean(record.titles[field.slice('title.'.length) as Locale]);
  if (field in FACT_GROUPS) return FACT_GROUPS[field as keyof typeof FACT_GROUPS].some((f) => record[f] != null);
  return record[field as (typeof LISTS)[number]].length > 0;
}
