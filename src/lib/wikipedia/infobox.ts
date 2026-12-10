/** The Wikipedias whose game articles Ludilist reads. */
export const WIKIS = ['de', 'en', 'fr'] as const;
export type Wiki = (typeof WIKIS)[number];

/** Parameters of an infobox: lowercase name to wikitext value, without empty ones. */
export type Infobox = ReadonlyMap<string, string>;

/** The game infobox of each Wikipedia, with its redirects; the name must end there (`Infobox game show` is another one). */
const TEMPLATES: Record<Wiki, RegExp> = {
  de: /\{\{\s*Infobox[ _]Spiel\s*(?=[|}])/gi,
  en: /\{\{\s*(?:Infobox[ _](?:(?:board )?game|wargame)|Wargame infobox)\s*(?=[|}])/gi,
  fr: /\{\{\s*Infobox[ _]Jeu\s*(?=[|}])/gi,
};

const withoutNotes = (wikitext: string) =>
  wikitext
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '');

/** Top-level parts of the template starting at `start`, its name first; null when it is never closed. */
function templateParts(text: string, start: number): string[] | null {
  const parts = [''];
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const pair = text.slice(i, i + 2);
    const opens = pair === '{{' || pair === '[[';
    const closes = pair === '}}' || pair === ']]';
    if (opens) depth++;
    if (closes) depth--;
    if (closes && depth === 0) return parts;
    if (opens || closes) {
      parts[parts.length - 1] += pair;
      i++;
    } else if (text[i] === '|' && depth === 1) parts.push('');
    else parts[parts.length - 1] += text[i];
  }
  return null;
}

/**
 * The article's game infobox, or null when it has none or several: an article about a series
 * does not say which of its games the linked one is.
 */
export function gameInfobox(wikitext: string, wiki: Wiki): Infobox | null {
  const text = withoutNotes(wikitext);
  const [start, ...others] = [...text.matchAll(TEMPLATES[wiki])].map((m) => m.index);
  if (start === undefined || others.length > 0) return null;
  const parts = templateParts(text, start);
  if (!parts) return null;
  return new Map(
    parts.slice(1).flatMap((part): [string, string][] => {
      const equals = part.indexOf('=');
      const value = part.slice(equals + 1).trim();
      return equals > 0 && value ? [[part.slice(0, equals).trim().toLowerCase(), value]] : [];
    }),
  );
}
