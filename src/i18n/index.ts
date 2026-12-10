import { en } from './en';
import { fr, type Dictionary } from './fr';
import type { Locale } from './locales';

export * from './locales';

const dictionaries: Record<Locale, Dictionary> = { fr, en };

export type MessageKey = keyof Dictionary;

/** Translation with `{variables}` substitution. */
export function t(locale: Locale, key: MessageKey, vars: Record<string, string | number> = {}): string {
  return dictionaries[locale][key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}

/** Long date in the reader's language; French writes the first of the month "1er", which `Intl` does not. */
export function formatDate(locale: Locale, date: Date): string {
  const formatted = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);
  return locale === 'fr' ? formatted.replace(/^1 /, '1er ') : formatted;
}

export function formatNumber(locale: Locale, n: number, digits = 0): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}
