import { filtersQuery, type Filters } from '../lib/filters';

/** Languages open on the site. To add one: add it here and in `astro.config.mjs`, and create its dictionary. */
export const locales = ['fr', 'en'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'fr';

export function isLocale(value: string | undefined): value is Locale {
  return locales.includes(value as Locale);
}

/** Translated URL segments, for readable addresses in every language. */
const segments = {
  games: { fr: 'jeux', en: 'games' },
  sources: { fr: 'sources', en: 'sources' },
  legal: { fr: 'mentions-legales', en: 'legal' },
  designers: { fr: 'auteurs', en: 'designers' },
  publishers: { fr: 'editeurs', en: 'publishers' },
} as const satisfies Record<string, Record<Locale, string>>;

export type Section = keyof typeof segments;

export function sectionFromSegment(locale: Locale, segment: string): Section | undefined {
  return (Object.keys(segments) as Section[]).find((s) => segments[s][locale] === segment);
}

/** Canonical paths of each page type, without a trailing slash. */
export const paths = {
  home: (locale: Locale) => `/${locale}`,
  games: (locale: Locale, page = 1, filters: Filters = {}) => `/${locale}/${segments.games[locale]}${filtersQuery(filters, page)}`,
  game: (locale: Locale, slug: string) => `/${locale}/${segments.games[locale]}/${slug}`,
  sources: (locale: Locale) => `/${locale}/${segments.sources[locale]}`,
  legal: (locale: Locale) => `/${locale}/${segments.legal[locale]}`,
  /** Designer and publisher slugs are the same in every language. */
  designer: (locale: Locale, slug: string, page = 1) => `/${locale}/${segments.designers[locale]}/${slug}${page > 1 ? `?page=${page}` : ''}`,
  publisher: (locale: Locale, slug: string, page = 1) => `/${locale}/${segments.publishers[locale]}/${slug}${page > 1 ? `?page=${page}` : ''}`,
};

/** A visitor's preferred language from the Accept-Language header. */
export function preferredLocale(acceptLanguage: string | null): Locale {
  if (!acceptLanguage) return defaultLocale;
  const ranked = acceptLanguage
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      return { lang: tag.toLowerCase().split('-')[0], q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter((r) => !Number.isNaN(r.q))
    .sort((a, b) => b.q - a.q);
  return (ranked.find((r) => isLocale(r.lang))?.lang as Locale | undefined) ?? defaultLocale;
}
