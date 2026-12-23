import { t, type Locale } from '../i18n';
import { FILTER_PARAMS } from './filters';
import { isShop, type ImageCredit } from './sources';

const unsafe: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/**
 * JSON to put in a `<script type="application/ld+json">`. Names come from outside sources:
 * without escaping, a `</script>` in a game name would close the tag and inject HTML.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => unsafe[c]!);
}

/**
 * robots.txt: everything open but the API and the filtered game lists. Those are already noindex, and every new
 * combination of criteria is a page rendered from the database; their pages (`?page=2`) stay open.
 */
export function robotsTxt(site: URL): string {
  return [
    'User-agent: *',
    'Allow: /',
    ...FILTER_PARAMS.map((param) => `Disallow: /*?${param}=`),
    'Disallow: /api/',
    '',
    `Sitemap: ${new URL('/sitemap.xml', site).href}`,
    '',
  ].join('\n');
}

/**
 * A game image for JSON-LD, with what Google reads as image metadata. A Wikipedia box stays a bare address:
 * its rights stay with its holder, unnamed. A publisher's image is all rights reserved (shown with its consent),
 * so it has no `license`; its page is where to ask for one, unless it is a shop's.
 */
export function imageJsonLd(imageUrl: string, credit: ImageCredit | null): string | Record<string, unknown> {
  if (credit?.from === 'commons') {
    return {
      '@type': 'ImageObject',
      contentUrl: imageUrl,
      ...(credit.author && { creator: { '@type': 'Person', name: credit.author }, creditText: credit.author, copyrightNotice: credit.author }),
      ...(credit.licenseUrl && { license: credit.licenseUrl }),
      acquireLicensePage: credit.pageUrl,
    };
  }
  if (credit?.from === 'publisher') {
    const notice = `© ${credit.name}`;
    return {
      '@type': 'ImageObject',
      contentUrl: imageUrl,
      creator: { '@type': 'Organization', name: credit.name },
      creditText: notice,
      copyrightNotice: notice,
      ...(credit.pageUrl && !credit.fromShop && { acquireLicensePage: credit.pageUrl }),
    };
  }
  return imageUrl;
}

/** The pages about the same game elsewhere, for JSON-LD: a shop's sells the game, it does not identify it. */
export const sameAsPages = (sources: { source: string; url: string | null }[]): string[] =>
  sources.flatMap((s) => (s.url && !isShop(s.source) ? [s.url] : []));

/**
 * A game page's description when Ludilist has no summary for it: name and year, then only the facts the game has.
 * `players`, `duration` and `age` come already formatted for the locale.
 */
export function gameMetaDescription(
  locale: Locale,
  game: { title: string; year: number | null; players: string | null; duration: string | null; age: string | null },
): string {
  const name = game.year ? `${game.title} (${game.year})` : game.title;
  const facts = [game.players && t(locale, 'game.metaPlayers', { players: game.players }), game.duration, game.age].filter(Boolean);
  return facts.length > 0
    ? t(locale, 'game.metaDescription', { name, facts: facts.join(', ') })
    : t(locale, 'game.metaDescriptionBare', { name });
}

/**
 * A game's facts in schema.org terms, the same values the page shows; a fact the game lacks is left out.
 * The game stays a `Game`, never a `Product`: Product's rich results need offers, reviews or ratings, which the data
 * rules exclude, so no rich result exists for it and these only help search engines understand the page.
 */
export function gameFactsJsonLd(game: {
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytime: number | null;
  maxPlaytime: number | null;
  minAge: number | null;
  eans: string[];
  categories: string[];
  mechanics: string[];
  artists: string[];
}): Record<string, unknown> {
  const longest = game.maxPlaytime ?? game.minPlaytime;
  return {
    ...(game.minPlayers && {
      numberOfPlayers: { '@type': 'QuantitativeValue', minValue: game.minPlayers, maxValue: game.maxPlayers ?? game.minPlayers },
    }),
    ...(longest && { timeRequired: `PT${longest}M` }),
    ...(game.minAge && {
      typicalAgeRange: `${game.minAge}-`,
      audience: { '@type': 'PeopleAudience', suggestedMinAge: game.minAge },
    }),
    ...(game.eans.length && {
      identifier: game.eans.map((ean) => ({ '@type': 'PropertyValue', propertyID: 'GTIN-13', value: ean })),
    }),
    ...(game.categories.length && { genre: game.categories }),
    ...(game.mechanics.length && { keywords: game.mechanics.join(', ') }),
    ...(game.artists.length && { contributor: game.artists.map((name) => ({ '@type': 'Person', name })) }),
  };
}

/** An image's text alternative: the game and what the image shows (its caption, such as "Box front"), or the game alone. */
export function imageAlt(locale: Locale, title: string, caption: string | null): string {
  if (!caption) return t(locale, 'game.imageAlt', { title });
  return t(locale, 'game.imageAltCaption', { title, caption: caption.charAt(0).toLocaleLowerCase(locale) + caption.slice(1) });
}
