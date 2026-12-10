import { contentsWords } from '../i18n/contents';
import type { Locale } from '../i18n/locales';

/** A size, in parentheses or not ("(56x87mm)", "58 x 88 mm"), reads the same in every language. */
const SIZE = /^\(\s*[\d.,]+\s*[x×*]\s*[\d.,]+\s*(?:mm|cm)?\s*\)$/i;
const TRAILING_SIZE = /\s+[\d.,]+\s*[x×*]\s*[\d.,]+\s*(?:mm|cm)?$/i;
/** A French article before a component without quantity ("la règle du jeu"), which English does without. */
const ARTICLE = /^(?:(?:la|le|les|un|une|des)\s+|l['’]\s*)/i;

/**
 * One component of a box in the reader's language: its quantity, a known name (with a common type: "cartes
 * Objectif" → "Objective cards"), known modifiers and a size are translated ("12 pions en bois" → "12 wooden pawns"); an item with any other word stays in French, whole, rather
 * than half translated.
 */
export function contentsItem(item: string, locale: Locale): string {
  const words = contentsWords[locale];
  if (!words) return item;
  const match = /^(?:(\d+)\s+)?(.+?)(\s*\([^)]*\))?$/.exec(item.trim());
  if (!match) return item;
  const [, quantity, body, parenthesis] = match;
  if (parenthesis && !SIZE.test(parenthesis.trim())) return item;
  const size = TRAILING_SIZE.exec(body!)?.[0].trim();

  let rest = body!.replace(TRAILING_SIZE, '').replace(ARTICLE, '').toLowerCase();
  const modifiers: string[] = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const [french, translated] of Object.entries(words.modifiers)) {
      if (rest.endsWith(` ${french}`)) {
        rest = rest.slice(0, -french.length - 1);
        modifiers.unshift(translated);
        changed = true;
      }
    }
  }
  const typed = /^(.+) (\S+)$/.exec(rest);
  const type = typed && words.types[typed[2]!] !== undefined && words.nouns[typed[1]!] !== undefined ? words.types[typed[2]!] : undefined;
  const noun = type ? `${type} ${words.nouns[typed![1]!]}` : words.nouns[rest];
  if (noun === undefined) return item;
  return [quantity, ...modifiers, noun, size, parenthesis?.trim()].filter(Boolean).join(' ');
}
