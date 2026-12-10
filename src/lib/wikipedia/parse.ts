import { slugify } from '../format';
import type { NamedRef, SourceGame } from '../sources';
import type { WikimediaImage } from '../wikimedia-images';
import { gameInfobox, type Infobox, type Wiki } from './infobox';

/** A game's article: its lead section and the Wikidata item it is about. */
export type Article = { pageId: number; title: string; wiki: Wiki; item: string; wikitext: string };

/** Infobox wording (lowercase) to the English name of a term of data/terms.json, for each Wikipedia. */
export type TermAliases = Record<Wiki, Record<'mechanic' | 'category', Record<string, string>>>;

type Range = [number, number];

/** The article's title without what tells it from its namesakes: "Azul (Spiel)" is "Azul". */
const gameTitle = (article: Article) => article.title.replace(/ \([^()]*\)$/, '');

// Every reader below knows a few forms and gives up on the others: a missing value is better than a wrong one.

const LINK = /\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g;
const DASH = '[-–—−]';
const LIST_TEMPLATE = /\{\{\s*(?:ubl|unbulleted list|plainlist|hlist|cslist|flatlist)\s*\|([^{}]*)\}\}/gi;

/** Links, emphasis and the simplest markup as text; unknown templates stay, so that no reader takes their content for a value. */
const plain = (value: string) =>
  value
    .replace(LINK, '$1')
    .replace(/\{\{\s*(?:unité|nombre|nobr|nowrap)\s*\|([^{}]*)\}\}/gi, (_, args: string) => args.replaceAll('|', ' '))
    .replace(/<(?:sup|small)[^>]*>|<\/(?:sup|small)>/gi, '')
    .replace(/'{2,}/g, '')
    .replace(/&nbsp;|&thinsp;| | /g, ' ')
    .replace(/&ndash;/g, '–');

const withoutAsides = (text: string) => text.replace(/\([^()]*\)/g, ' ');
const oneLine = (value: string) => withoutAsides(plain(value)).replace(/\s+/g, ' ').trim().toLowerCase();

const APPROXIMATE_YEAR =
  /\b(?:vers|about|ca|circa|um|c\.|before|vor|avant|nach|after|since|seit|env|century|centuries|jh|jahrhundert\w*|siècles?)(?![\p{L}])/iu;
// Not a decade ("1980s", "1990er").
const YEAR = /(?<!\d)(1[89]\d\d|20\d\d)(?!\d|s\b|er\b)/g;

/** The earliest year, unless the date is approximate. */
export function parseYear(value: string): number | null {
  if (APPROXIMATE_YEAR.test(plain(value))) return null;
  const years = [...plain(value).matchAll(YEAR)].map((m) => Number(m[1])).filter((y) => y <= new Date().getFullYear() + 1);
  return years.length > 0 ? Math.min(...years) : null;
}

const PLAYERS = new RegExp(`^(\\d{1,2})(?: ?(${DASH}|bis|to|à|oder|or|ou) ?(\\d{1,2}))?(?: (?:spieler|players|joueurs|personen))?$`);

export function parsePlayers(value: string): Range | null {
  const match = PLAYERS.exec(oneLine(value));
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[3] ?? match[1]);
  // "2 or 4" is not a range, unless the two numbers follow each other.
  if (/^(?:oder|or|ou)$/.test(match[2] ?? '') && max !== min + 1) return null;
  return min > 0 && min <= max ? [min, max] : null;
}

const HOURS = '(?:stunden?|std\\.?|hours?|hrs?|heures?|h)';
const MINUTES = '(?:minuten|minutes?|min\\.?|mins\\.?|mn)';
const NUMBER = '(\\d{1,3}(?:[.,]\\d)?)';
const APPROXIMATELY = /^(?:(?:ca|circa|etwa|env|environ|about|around|approx|approximately|de)\b\.?|[~≈])\s*/;
const DURATION_RANGE = new RegExp(`^${NUMBER} ?(?:(${HOURS})|(${MINUTES}))? ?(?:${DASH}|bis|to|à) ?${NUMBER} ?(?:(${HOURS})|(${MINUTES}))$`);
const DURATION = new RegExp(`^${NUMBER} ?(?:(${HOURS})|(${MINUTES}))$`);
const HOURS_AND_MINUTES = new RegExp(`^(\\d{1,2}) ?${HOURS} ?(?:and|et|und)? ?(\\d{1,2})(?: ?${MINUTES})?$`);

const minutes = (n: string, hours: string | undefined) => Math.round(Number(n.replace(',', '.')) * (hours ? 60 : 1));

/** Play time in minutes; a value without a unit is unknown. */
export function parsePlaytime(value: string): Range | null {
  const text = oneLine(value).replace(APPROXIMATELY, '');
  const whole = HOURS_AND_MINUTES.exec(text);
  const single = DURATION.exec(text);
  const range = DURATION_RANGE.exec(text);
  let min: number;
  let max: number;
  if (whole) min = max = Number(whole[1]) * 60 + Number(whole[2]);
  else if (single) min = max = minutes(single[1]!, single[2]);
  else if (range) {
    // "2 to 4 hours": the unit of the first number is the second one's.
    min = minutes(range[1]!, range[2] ?? (range[3] ? undefined : range[5]));
    max = minutes(range[4]!, range[5]);
  } else return null;
  return min > 0 && min <= max ? [min, max] : null;
}

const AGE = new RegExp(
  `^(?:ab|from|ages?|à partir de|dès)? ?(\\d{1,2}) ?(?:${DASH} ?(?:\\d{2}|adult))? ?\\+? ?(?:years?|jahren?|jahre|ans)? ?(?:old)? ?(?:\\+|up|and up|and above|and older|or older|& up|to adult|et plus)?$`,
);

export function parseAge(value: string): number | null {
  const age = Number(AGE.exec(oneLine(value))?.[1] ?? 0);
  return age > 0 && age <= 21 ? age : null;
}

const NOBODY =
  /^(?:u\. ?a|et al|diverse|divers|verschiedene|various|others?|andere|unknown|unbekannt|inconnu|tradition|many|several|multiple|public domain|domaine public|gemeinfrei|anonym|none|keine?r?$|siehe|see|voir|self|n\. ?n\.?$|(?:deutsch|german|english)$)/i;
// What a comma leaves of "Greater Than Games, LLC" or "T. Erickson, Jr.".
const SUFFIX = /^(?:jr|sr|llc|inc|ltd|gmbh|corp|co|s\.?a)\.?$/i;
const MAX_NAME_LENGTH = 40;

/** A company named in an infobox, with the article its name links to when the name is that link alone. */
export type Company = { name: string; link: string | null };

/** Names listed in a value, each once. A company name is not split on "and", nor is a link. Doubtful names are left out. */
export function parseNames(value: string, kind: 'person' | 'company'): string[] {
  return namedParts(value, kind).map((p) => p.name);
}

/** Companies listed in a value, each once, with their link: see `parseNames`. */
export function parseCompanies(value: string): Company[] {
  return namedParts(value, 'company');
}

const LINK_WITH_TARGET = /\[\[([^[\]|]*)(?:\|([^[\]|]*))?\]\]/g;

function namedParts(value: string, kind: 'person' | 'company'): Company[] {
  const links: { text: string; target: string }[] = [];
  const listed = plain(
    value
      .replace(/\[\[(?:Datei|File|Image|Fichier|Bild):[^\]]*\]\]/gi, '')
      .replace(LIST_TEMPLATE, (_, items: string) =>
        items
          .replace(/\[\[[^\]]*\]\]/g, (l) => l.replaceAll('|', '\u0001'))
          .replaceAll('|', '\n')
          .replaceAll('\u0001', '|'),
      )
      // A link is one name, whatever it contains: hidden from the splitting below.
      .replace(LINK_WITH_TARGET, (_, target: string, text?: string) => `\u0002${links.push({ text: text ?? target, target: target.split('#')[0]!.trim() }) - 1}\u0003`),
  );
  const separator = kind === 'person' ? /<br\s*\/?>|[\n,;/*•]|\s(?:and|und|et|&)\s/i : /<br\s*\/?>|[\n,;/*•]/i;
  const names = withoutAsides(listed)
    .split(separator)
    .map((part) => ({
      linked: part.includes('\u0002'),
      bare: /^\s*\u0002\d+\u0003\s*$/.test(part),
      name: part.replace(/\u0002(\d+)\u0003/g, (_, i: string) => links[Number(i)]!.text),
      link: /^\s*\u0002(\d+)\u0003\s*$/.exec(part)?.[1],
    }))
    .map(({ name, link, ...rest }) => ({
      link: link === undefined ? null : links[Number(link)]!.target || null,
      ...rest,
      name: withoutAsides(plain(name))
        .replace(/\s+/g, ' ')
        .replace(/\s+u\. ?a\.?$/, '')
        .trim()
        .replace(/^(?:and|und|et|&)\s+|\s+(?:and|und|et|&)$/gi, ''),
    }))
    .filter(
      ({ linked, bare, name }) =>
        name.length >= 2 &&
        name.length <= MAX_NAME_LENGTH &&
        !NOBODY.test(name) &&
        !SUFFIX.test(name) &&
        !/[{}[\]|=<>:]|https?|&\w+;/.test(name) &&
        (linked || /^\p{Lu}/u.test(name)) &&
        // Unlinked, a lone word is as often a place ("Düsseldorf") or a role ("Design") as a pseudonym.
        (linked || kind === 'company' || /\s/.test(name)) &&
        !/ – | puis /.test(name) &&
        // Digits are part of a linked name ("2F-Spiele"), but a note elsewhere ("Edition 2010").
        (bare || !/\d/.test(name)) &&
        // "Inka und Markus Brand" is two people; a company may be named so, if the name is linked as a whole.
        ((bare && kind === 'company') || !/\s(?:and|und|et)\s/i.test(name)),
    )
    .map(({ name, link }) => ({ name, link }));
  return names.filter((n, i) => names.findIndex((o) => o.name === n.name) === i);
}

/** Parameters read in each infobox, the first one present winning; a list gathers all of its parameters. */
const numbered = (name: string) => [1, 2, 3, 4, 5, 6].map((n) => `${name}${n}`);
const PARAMS = {
  de: {
    year: ['erscheinungsjahr'],
    playtime: ['dauer'],
    age: ['alter'],
    designers: ['autor'],
    artists: ['grafik'],
    publishers: ['verlag'],
    mechanics: ['art'],
    categories: ['art'],
  },
  en: {
    year: ['date', 'years'],
    playtime: ['playing_time'],
    age: ['ages'],
    designers: ['designer'],
    artists: ['illustrator'],
    publishers: ['publisher'],
    mechanics: ['genre'],
    categories: ['genre'],
  },
  fr: {
    year: ['année', 'année0'],
    playtime: ['durée'],
    age: ['âge mini'],
    designers: ['auteur0', ...numbered('auteur')],
    artists: ['illustrateur0', ...numbered('illustrateur')],
    publishers: ['éditeur', 'éditeur0', 'éditeur1'],
    mechanics: numbered('mécanisme'),
    categories: numbered('thème'),
  },
} as const satisfies Record<Wiki, Record<string, readonly string[]>>;

/** Wording of the terms of an infobox (types, genres, mechanics, themes), lowercase: what the aliases are keyed by. */
export function termLabels(box: Infobox, wiki: Wiki, list: 'mechanics' | 'categories'): string[] {
  const values = PARAMS[wiki][list].flatMap((p) => box.get(p) ?? []);
  const items = values.flatMap((v) =>
    plain(v.replace(LIST_TEMPLATE, (_, args: string) => args.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replaceAll('|', '\n'))).split(/<br\s*\/?>|[\n,;/*•]/i),
  );
  return [...new Set(items.map((i) => withoutAsides(i).replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean))];
}

const named = (names: string[]): NamedRef[] => names.map((name) => ({ name }));

function players(box: Infobox, wiki: Wiki): Range | null {
  if (wiki !== 'fr') return parsePlayers(box.get(wiki === 'de' ? 'mitspieler' : 'players') ?? '');
  const min = box.get('joueurs mini');
  const max = box.get('joueurs maxi');
  return min ? parsePlayers(max ? `${min} à ${max}` : min) : null;
}

const IMAGE_PARAMS = ['bild', 'image', 'image_link', 'image2', 'logo'];

/**
 * Whether the article's lead image shows the game: the infobox shows it, or its file is named after the game.
 * Others may be a designer, a prize ceremony or any deck of cards.
 */
export function showsGame(article: Article, imageFile: string): boolean {
  const box = gameInfobox(article.wikitext, article.wiki);
  const file = imageFile.toLowerCase();
  if (IMAGE_PARAMS.some((p) => box?.get(p)?.replaceAll('_', ' ').toLowerCase().includes(file))) return true;
  const title = slugify(gameTitle(article));
  return title !== '' && `-${slugify(imageFile.replace(/\.\w+$/, ''))}-`.includes(`-${title}-`);
}

/** Publishers named in the article's infobox, with their links. */
export function infoboxCompanies(article: Article): Company[] {
  const box = gameInfobox(article.wikitext, article.wiki);
  return box ? PARAMS[article.wiki].publishers.flatMap((p) => parseCompanies(box.get(p) ?? '')) : [];
}

/**
 * Facts of a game article's infobox as a source record; none when the article has no infobox, or an unclear one.
 * `publisher` ties each publisher named to its Wikidata item when it can (see `publisherRef`); by default, names alone.
 */
export function toSourceGame(
  article: Article,
  aliases: TermAliases,
  image?: WikimediaImage,
  publisher: (company: Company) => NamedRef = ({ name }) => ({ name }),
): SourceGame {
  const { wiki } = article;
  const box = gameInfobox(article.wikitext, wiki) ?? new Map<string, string>();
  const first = (params: readonly string[]) => params.map((p) => box.get(p)).find(Boolean) ?? '';
  const names = (params: readonly string[]) => named([...new Set(params.flatMap((p) => parseNames(box.get(p) ?? '', 'person')))]);
  const terms = (list: 'mechanics' | 'categories') => {
    const known = aliases[wiki][list === 'mechanics' ? 'mechanic' : 'category'];
    return named([...new Set(termLabels(box, wiki, list).flatMap((label) => known[label] ?? []))]);
  };
  const params = PARAMS[wiki];
  const [minPlayers, maxPlayers] = players(box, wiki) ?? [null, null];
  const [minPlaytime, maxPlaytime] = parsePlaytime(first(params.playtime)) ?? [null, null];
  return {
    source: `wikipedia-${wiki}`,
    externalId: String(article.pageId),
    name: gameTitle(article),
    titles: {},
    yearPublished: parseYear(first(params.year)),
    minPlayers,
    maxPlayers,
    minPlaytime,
    maxPlaytime,
    minAge: parseAge(first(params.age)),
    imageUrl: image?.imageUrl ?? null,
    thumbnailUrl: image?.thumbnailUrl ?? null,
    imageCredit: image?.credit ?? null,
    designers: names(params.designers),
    artists: names(params.artists),
    publishers: infoboxCompanies(article).map(publisher).filter((ref, i, all) => all.findIndex((o) => (o.wikidata ?? o.name) === (ref.wikidata ?? ref.name)) === i),
    mechanics: terms('mechanics'),
    categories: terms('categories'),
    awards: [],
    rating: null,
    notability: null,
    crossIds: { wikidata: article.item },
  };
}
