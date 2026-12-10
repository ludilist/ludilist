import { locales, type Locale } from '../../i18n/locales';
import type { WikimediaImage } from '../wikimedia-images';
import type { NamedRef, SourceGame } from '../sources';

/** An entity as returned by the `wbgetentities` API (labels, aliases, claims and sitelinks). */
export type WikidataEntity = {
  id: string;
  labels: Record<string, { value: string }>;
  aliases?: Record<string, { value: string }[]>;
  claims: Record<string, Claim[]>;
  sitelinks?: Record<string, { title: string }>;
};
type Claim = {
  rank: 'preferred' | 'normal' | 'deprecated';
  mainsnak: { snaktype: string; datavalue?: { value: unknown } };
};
type Quantity = { amount: string; unit: string };

const UNIT = 'http://www.wikidata.org/entity/';
const MINUTES_PER_UNIT: Record<string, number> = { [`${UNIT}Q7727`]: 1, [`${UNIT}Q25235`]: 60 };
// "years old", "year", "annum", or no unit at all.
const AGE_UNITS = new Set([`${UNIT}Q24564698`, `${UNIT}Q577`, `${UNIT}Q1092296`, '1']);

// "Developer" (P178) is left out: on game items it often names a studio rather than a designer.
const DESIGNER_PROPS = ['P287', 'P170', 'P50'];
const ARTIST_PROP = 'P110';
const PUBLISHER_PROP = 'P123';
const GENRE_PROP = 'P136';
const AWARD_PROP = 'P166';
const EXPANSION_OF_PROP = 'P8646';

// Ids of other game directories, which list published games: Luding, Myludo, Tric Trac, Spiel des Jahres.
const DIRECTORY_PROPS = ['P3528', 'P14579', 'P14915', 'P11025'];

/** Wikidata genre to the English name of a term of data/terms.json (data/wikidata-genres.json). */
export type GenreTerms = Record<'mechanic' | 'category', Record<string, string>>;

// Selections of candidates are not prizes; and a prize named after BGG would name it where none of its data is shown.
const NOT_AWARDS = /recommendation list|auswahlliste|empfehlungsliste|nominat|nominier|shortlist|longlist|boardgamegeek/i;

/** Values of a property: deprecated statements ignored, preferred ones only when there are any. */
function values(entity: WikidataEntity, prop: string): unknown[] {
  const claims = (entity.claims[prop] ?? []).filter((c) => c.rank !== 'deprecated' && c.mainsnak.snaktype === 'value');
  const preferred = claims.filter((c) => c.rank === 'preferred');
  return (preferred.length > 0 ? preferred : claims).map((c) => c.mainsnak.datavalue!.value);
}

/** Positive amounts in the wanted unit, rounded: Wikidata may give fractions (0.625 h, 37.5 min), the site stores integers. */
const amounts = (entity: WikidataEntity, prop: string, units: (unit: string) => number | undefined) =>
  (values(entity, prop) as Quantity[]).flatMap((q) => {
    const factor = units(q.unit);
    const n = Math.round(Number(q.amount) * (factor ?? Number.NaN));
    return Number.isFinite(n) && n > 0 ? [n] : [];
  });

const min = (ns: number[]) => (ns.length > 0 ? Math.min(...ns) : null);
const max = (ns: number[]) => (ns.length > 0 ? Math.max(...ns) : null);
const count = (entity: WikidataEntity, prop: string) => min(amounts(entity, prop, (u) => (u === '1' ? 1 : undefined)));

/** Year of the earliest date of this property, when known at least to the year. */
function firstYear(entity: WikidataEntity, prop: string): number | null {
  const years = (values(entity, prop) as { time: string; precision: number }[]).flatMap((t) => {
    const match = /^\+(\d+)-/.exec(t.time);
    return match && t.precision >= 9 ? [Number(match[1])] : [];
  });
  return min(years);
}

const itemIds = (entity: WikidataEntity, props: string[]) => [...new Set(props.flatMap((p) => (values(entity, p) as { id: string }[]).map((v) => v.id)))];

const LATIN = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\s]+$/u;

/**
 * The name shown when no title exists in the reader's language: English, the multilingual default (`mul`),
 * an open language, then any Latin-alphabet label before other alphabets, so every open language can read it.
 */
function label(entity: WikidataEntity): string | undefined {
  const labels = entity.labels;
  for (const lang of ['en', 'mul', ...locales]) if (labels[lang]) return labels[lang].value;
  const all = Object.values(labels).map((l) => l.value);
  return all.find((v) => LATIN.test(v)) ?? all[0];
}

/** Publishers of a game: their items. */
export function publisherIds(entity: WikidataEntity): string[] {
  return itemIds(entity, [PUBLISHER_PROP]);
}

/** A publisher's item: the name shown, its BGG id, every label and alias in any language, and what it is an instance of. */
export type PublisherItem = { id: string; name: string; bggId: number | null; names: string[]; kinds: string[] };

export function toPublisherItem(entity: WikidataEntity): PublisherItem | null {
  const name = label(entity);
  if (!name) return null;
  const bggId = Number((values(entity, 'P6160') as string[])[0]);
  const names = [...Object.values(entity.labels), ...Object.values(entity.aliases ?? {}).flat()].map((l) => l.value);
  const kinds = (entity.claims.P31 ?? []).flatMap((c) =>
    c.rank !== 'deprecated' && c.mainsnak.snaktype === 'value' ? [(c.mainsnak.datavalue!.value as { id: string }).id] : [],
  );
  return { id: entity.id, name, bggId: Number.isInteger(bggId) && bggId > 0 ? bggId : null, names: [...new Set(names)], kinds };
}

/**
 * Whether an item without a BGG id was published as a game: listed by another directory, or with a publisher,
 * a designer or a date and at least one Wikimedia page. The others are mostly traditional games and variants.
 */
export function isPublishedGame(entity: WikidataEntity): boolean {
  const has = (props: string[]) => props.some((p) => values(entity, p).length > 0);
  return has(DIRECTORY_PROPS) || (has([PUBLISHER_PROP, ...DESIGNER_PROPS, 'P577']) && Object.keys(entity.sitelinks ?? {}).length > 0);
}

/** People, publishers and awards a game points to: their labels and BGG ids need a second call. */
export function referencedIds(entity: WikidataEntity): string[] {
  return itemIds(entity, [...DESIGNER_PROPS, ARTIST_PROP, PUBLISHER_PROP, AWARD_PROP]);
}

/** The game's image (P18): a file name on Wikimedia Commons, whose thumbnails and credit need a call to Commons. */
export function imageFile(entity: WikidataEntity): string | null {
  return (values(entity, 'P18') as string[])[0] ?? null;
}

/** A publisher's facts on Wikidata; its country and group as items, to be looked up. */
export type PublisherFacts = {
  country: string | null;
  founded: number | null;
  dissolved: number | null;
  website: string | null;
  parent: string | null;
  wikipedia: Partial<Record<Locale, string>>;
  logoFile: string | null;
};

export function toPublisherFacts(entity: WikidataEntity): PublisherFacts {
  const website = (values(entity, 'P856') as string[]).find((url) => /^https?:\/\/[^\s/]+\.[^\s]+$/.test(url)) ?? null;
  return {
    country: (values(entity, 'P17') as { id: string }[])[0]?.id ?? null,
    founded: firstYear(entity, 'P571'),
    dissolved: firstYear(entity, 'P576'),
    website,
    parent: (values(entity, 'P749') as { id: string }[])[0]?.id ?? null,
    wikipedia: Object.fromEntries(locales.flatMap((l) => (entity.sitelinks?.[`${l}wiki`] ? [[l, entity.sitelinks[`${l}wiki`]!.title]] : []))),
    logoFile: (values(entity, 'P154') as string[])[0] ?? null,
  };
}

/** A country's ISO 3166-1 alpha-2 code, which `Intl.DisplayNames` names in every language. */
export function countryCode(entity: WikidataEntity): string | null {
  const code = (values(entity, 'P297') as string[])[0];
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Title of the game's English Wikipedia article, whose lead image is often the box. */
export function englishTitle(entity: WikidataEntity): string | null {
  return entity.sitelinks?.enwiki?.title ?? null;
}

/** Articles to look up for a box, leaving out the games whose rights holder asked for their box to be removed. */
export function coverArticles(entities: WikidataEntity[], removed: ReadonlySet<string>): string[] {
  return entities.flatMap((e) => (removed.has(e.id) ? [] : (englishTitle(e) ?? [])));
}

/** Names and BGG ids of these items; people and publishers keep their item too, which tells them apart whatever their name. */
function namedRefs(ids: string[], refs: Map<string, WikidataEntity>, bggProp: string): NamedRef[] {
  return ids.flatMap((id) => {
    const ref = refs.get(id);
    const name = ref && label(ref);
    if (!name) return [];
    const bggId = Number((values(ref, bggProp) as string[])[0]);
    return [{ name, bggId: Number.isInteger(bggId) && bggId > 0 ? bggId : null, wikidata: id }];
  });
}

/**
 * A Wikidata game in the shape shared by every source. `bggId` comes from the item list, already checked
 * to belong to this item only; null for an item without one. `covers` holds the boxes fetched for `englishTitle`, shown first, and `images` the Commons
 * images fetched for `imageFile`. `genres` names the mechanics and categories Ludilist knows. Ratings are not taken from Wikidata.
 */
export function toSourceGame(
  entity: WikidataEntity,
  refs: Map<string, WikidataEntity>,
  bggId: string | null,
  images: Map<string, WikimediaImage> = new Map(),
  covers: Map<string, WikimediaImage> = new Map(),
  genres: GenreTerms = { mechanic: {}, category: {} },
): SourceGame | null {
  const name = label(entity);
  if (!name) return null;
  const playtimes = amounts(entity, 'P2047', (u) => MINUTES_PER_UNIT[u]);
  const article = englishTitle(entity);
  const file = imageFile(entity);
  const genreTerms = (kind: 'mechanic' | 'category') =>
    [...new Set(itemIds(entity, [GENRE_PROP]).flatMap((id) => genres[kind][id] ?? []))].map((name): NamedRef => ({ name }));
  const image = (article ? covers.get(article) : undefined) ?? (file ? images.get(file) : undefined);
  const [expansionOf] = itemIds(entity, [EXPANSION_OF_PROP]);
  return {
    source: 'wikidata',
    externalId: entity.id,
    name,
    titles: Object.fromEntries(locales.flatMap((l) => (entity.labels[l] ? [[l, entity.labels[l].value]] : []))) as Partial<Record<Locale, string>>,
    // The inception (P571) stands in for a missing publication date.
    yearPublished: firstYear(entity, 'P577') ?? firstYear(entity, 'P571'),
    minPlayers: count(entity, 'P1872'),
    maxPlayers: count(entity, 'P1873'),
    minPlaytime: min(playtimes),
    maxPlaytime: max(playtimes),
    minAge: min(amounts(entity, 'P2899', (u) => (AGE_UNITS.has(u) ? 1 : undefined))),
    imageUrl: image?.imageUrl ?? null,
    thumbnailUrl: image?.thumbnailUrl ?? null,
    imageCredit: image?.credit ?? null,
    designers: namedRefs(itemIds(entity, DESIGNER_PROPS), refs, 'P3505'),
    artists: namedRefs(itemIds(entity, [ARTIST_PROP]), refs, 'P3505'),
    publishers: namedRefs(itemIds(entity, [PUBLISHER_PROP]), refs, 'P6160'),
    mechanics: genreTerms('mechanic'),
    categories: genreTerms('category'),
    awards: itemIds(entity, [AWARD_PROP]).flatMap((id): NamedRef[] => {
      const name = refs.has(id) ? label(refs.get(id)!) : undefined;
      return name && !NOT_AWARDS.test(name) ? [{ name }] : [];
    }),
    rating: null,
    notability: Object.keys(entity.sitelinks ?? {}).length,
    crossIds: bggId ? { bgg: bggId } : {},
    ...(expansionOf && { expansionOf }),
  };
}

/**
 * Expansions to import besides the listed games: those not listed already, each with its BGG id only when that id
 * belongs to it alone (as for games), otherwise without one.
 */
export function expansionItems(rows: { item: string; bggId: string | null }[], listed: ReadonlySet<string>) {
  const { pairs } = unambiguousPairs(rows.flatMap((r) => (r.bggId === null ? [] : [{ item: r.item, bggId: r.bggId }])));
  const bggOf = new Map(pairs.map((p) => [p.item, p.bggId]));
  const items = [...new Set(rows.map((r) => r.item))].filter((item) => !listed.has(item));
  return items.map((item) => ({ item, bggId: bggOf.get(item) ?? null }));
}

/** The listed games restricted to the requested items, and the requested items that are not in the list. */
export function onlyItems<T extends { item: string }>(todo: T[], only: readonly string[]) {
  const wanted = new Set(only);
  const items = todo.filter((t) => wanted.has(t.item));
  const found = new Set(items.map((t) => t.item));
  return { items, missing: only.filter((id) => !found.has(id)) };
}

/**
 * Item/BGG id pairs that are one-to-one. An item with several BGG ids, or a BGG id on several items,
 * is left out: linking it would risk merging two different games.
 */
export function unambiguousPairs(rows: { item: string; bggId: string }[]) {
  const byItem = new Map<string, Set<string>>();
  const byBgg = new Map<string, Set<string>>();
  for (const { item, bggId } of rows) {
    byItem.set(item, (byItem.get(item) ?? new Set()).add(bggId));
    byBgg.set(bggId, (byBgg.get(bggId) ?? new Set()).add(item));
  }
  const pairs = [...byItem].flatMap(([item, ids]) => {
    const [bggId] = ids;
    return ids.size === 1 && byBgg.get(bggId!)!.size === 1 ? [{ item, bggId: bggId! }] : [];
  });
  return { pairs, skipped: byItem.size - pairs.length };
}
