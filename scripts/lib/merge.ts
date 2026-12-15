import { locales, type Locale } from '../../src/i18n/locales';
import { byPriority, type DataSource, type EditionImage, type NamedRef, type SourceEdition, type SourceGame, type SourceRating } from '../../src/lib/sources';

/** Fields taken together from one source, so a range never mixes two sources. */
const FACT_GROUPS = {
  name: ['name'],
  yearPublished: ['yearPublished'],
  players: ['minPlayers', 'maxPlayers'],
  playtime: ['minPlaytime', 'maxPlaytime'],
  minAge: ['minAge'],
  image: ['imageUrl', 'thumbnailUrl', 'imageCredit'],
  notability: ['notability'],
  baseGame: ['expansionOf'],
} as const satisfies Record<string, readonly (keyof SourceGame)[]>;

const LISTS = ['designers', 'artists', 'publishers', 'mechanics', 'categories', 'awards'] as const;

type Fact = (typeof FACT_GROUPS)[keyof typeof FACT_GROUPS][number];
type List = (typeof LISTS)[number];

export type MergedGame = {
  facts: Pick<SourceGame, Fact>;
  lists: Record<List, NamedRef[]>;
  titles: Partial<Record<Locale, string>>;
  /** Source of each merged field: fact group, list, or `title.<locale>`. */
  provenance: Record<string, DataSource>;
  ratings: ({ source: DataSource } & SourceRating)[];
  /** Barcodes of every edition, from every source: each reprint and each publisher adds its own. */
  eans: string[];
  /** Every box of the game, one per edition key, each described by the highest-priority source that lists it. */
  editions: (SourceEdition & { source: DataSource })[];
  /** The images of the game itself, from the source of its image; absent when that source has none. */
  images?: EditionImage[];
};

/** The game as shown on the site, rebuilt from all its source records: the order they arrived in does not matter. */
export function mergeRecords(records: SourceGame[]): MergedGame {
  const ranked = byPriority(records, (r) => r.source);
  const provenance: Record<string, DataSource> = {};

  const facts = {} as Record<Fact, unknown>;
  let images: EditionImage[] | undefined;
  for (const [group, fields] of Object.entries(FACT_GROUPS)) {
    const rankedForGroup = byPriority(records, (r) => r.source, group);
    const from = rankedForGroup.find((r) => fields.some((f) => r[f] != null)) ?? rankedForGroup[0]!;
    for (const f of fields) facts[f] = from[f];
    if (fields.some((f) => from[f] != null)) provenance[group] = from.source;
    if (group === 'image') images = from.images;
  }

  const lists = {} as Record<List, NamedRef[]>;
  for (const list of LISTS) {
    const from = ranked.find((r) => r[list].length > 0);
    lists[list] = from?.[list] ?? [];
    if (from) provenance[list] = from.source;
  }
  // Ludilist names a game's original publisher; the next source's publishers follow, as they hold the local editions.
  if (provenance.publishers === 'ludilist') {
    const next = ranked.find((r) => r.source !== 'ludilist' && r.publishers.length > 0);
    const known = new Set(lists.publishers.map((p) => p.name.toLowerCase()));
    lists.publishers = [...lists.publishers, ...(next?.publishers.filter((p) => !known.has(p.name.toLowerCase())) ?? [])];
  }

  const titles: Partial<Record<Locale, string>> = {};
  for (const locale of locales) {
    const from = ranked.find((r) => r.titles[locale]);
    if (!from) continue;
    titles[locale] = from.titles[locale];
    provenance[`title.${locale}`] = from.source;
  }

  // One per site: of two records of one source, joined on this game, the first.
  const ratings: MergedGame['ratings'] = [];
  for (const { source, rating } of ranked) if (rating && !ratings.some((r) => r.source === source)) ratings.push({ source, ...rating });

  const eans = [...new Set(records.flatMap((r) => r.eans ?? []))].sort();

  const editions = new Map<string, MergedGame['editions'][number]>();
  for (const r of ranked) for (const e of r.editions ?? []) if (!editions.has(e.editionKey)) editions.set(e.editionKey, { ...e, source: r.source });

  return {
    facts: facts as MergedGame['facts'],
    lists,
    titles,
    provenance,
    ratings,
    eans,
    editions: [...editions.values()].sort((a, b) => a.editionKey.localeCompare(b.editionKey)),
    // Left out rather than empty: the fingerprint of games without such images must not change.
    ...(images && { images }),
  };
}
