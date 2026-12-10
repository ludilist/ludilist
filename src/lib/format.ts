import { t, type Locale } from '../i18n';

type Range = { min: number | null; max: number | null };

function range(
  locale: Locale,
  { min, max }: Range,
  keys: { range: 'game.playersValue' | 'game.durationValue'; single: 'game.playersSingle' | 'game.durationSingle' },
) {
  if (min == null && max == null) return null;
  if (min == null || max == null || min === max) return t(locale, keys.single, { n: (min ?? max)! });
  return t(locale, keys.range, { min, max });
}

export const formatPlayers = (locale: Locale, min: number | null, max: number | null) =>
  range(locale, { min, max }, { range: 'game.playersValue', single: 'game.playersSingle' });

export const formatDuration = (locale: Locale, min: number | null, max: number | null) =>
  range(locale, { min, max }, { range: 'game.durationValue', single: 'game.durationSingle' });

export const formatAge = (locale: Locale, age: number | null) => (age ? t(locale, 'game.ageValue', { n: age }) : null);

/** Turns a name into a URL segment: "Les Aventuriers du Rail" → "les-aventuriers-du-rail". */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The paragraphs of a Ludilist summary, separated by blank lines; the first one presents the game on its own. */
export const summaryParagraphs = (summary: string) =>
  summary
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== '');
