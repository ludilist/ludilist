import type { ImageCredit } from './sources';

/** A file page as returned by the `imageinfo` API of Commons or Wikipedia (`formatversion=2`), with the properties Ludilist asks for. */
export type FilePage = {
  title: string;
  missing?: boolean;
  imageinfo?: {
    thumburl?: string;
    descriptionurl?: string;
    extmetadata?: Partial<Record<'Artist' | 'LicenseShortName' | 'LicenseUrl', { value: string }>>;
  }[];
};

/** An image ready to show: a page-sized and a list-sized thumbnail, and its credit. */
export type WikimediaImage = { imageUrl: string; thumbnailUrl: string | null; credit: ImageCredit };

const MAX_AUTHOR_LENGTH = 60;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Text of a metadata field: Commons gives HTML (links to user pages, spans, hidden copies), the site shows text only. */
export function plainText(html: string): string {
  return html
    .replace(/<(\w+)[^>]*display:\s*none[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? entity;
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// Commons placeholders: they name nobody, and are in English only.
const NO_AUTHOR = /^(unknown( author)?|anonymous|author unknown)$/i;

/**
 * Wording Commons and Wikipedia wrap around a name: each step keeps the name and drops the rest.
 * The full credit stays one click away, on the file page linked under the image.
 */
const AUTHOR_CLEANUPS: [RegExp, string][] = [
  [/^No machine-readable author provided\. (.+) assumed \(based on copyright claims\)\.$/, '$1'],
  [/^(?:The )?original uploader was (.+?) at (?:\S+ Wikipedia|\S+\.wikipedia)\.?$/i, '$1'],
  [/^Own work by (.+?)(?: \(talk\))?(?:,.*)?$/i, '$1'],
  [/^User (.+) on \S+\.wikipedia$/i, '$1'],
  // Where a Flickr photographer lives: "Geoff Peters from Vancouver, BC, Canada".
  [/ (?::: )?from [^,]+, .+$/, ''],
  // A source file name before the author: "Img_3348.jpg: Clarence Risher".
  [/^\S+\.(?:jpe?g|png|gif|svg|tiff?): /i, ''],
  // A talk-page signature, with its date: "Peng (talk) 10:39, 28 October 2009 (UTC)".
  [/ \(talk\)(?: \d{1,2}:\d{2}, .+? \(UTC\))?/g, ''],
  [/ at \S+ Wikipedia(?: \(Original text: [^)]*\))?/g, ''],
  // An e-mail address or a web address, and whatever follows it (camera, lens…).
  [/ \S+ ?(?:\[at\]|@) ?\S+.*$| https?:\/\/.*$/, ''],
  // The same name twice: "Roland Scheicher / Roland Scheicher".
  [/^(.+) \/ \1$/, '$1'],
];

/** The author as a short text, without Commons placeholders; null when nobody is named. */
function authorOf(html: string): string | null {
  const text = AUTHOR_CLEANUPS.reduce((t, [pattern, by]) => t.replace(pattern, by), plainText(html)).trim();
  if (!text || NO_AUTHOR.test(text)) return null;
  if (text.length <= MAX_AUTHOR_LENGTH) return text;
  // Cut at the last whole word that fits.
  const cut = text.slice(0, MAX_AUTHOR_LENGTH);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : MAX_AUTHOR_LENGTH - 1).replace(/[\s,;:/(-]+$/, '')}…`;
}

/** The address as https, or null when it is not a web address (Commons writes some as `//host/path`). */
function httpsUrl(value: string | undefined, host?: RegExp): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value);
    return url.protocol === 'https:' && (!host || host.test(url.hostname)) ? url.href : null;
  } catch {
    return null;
  }
}

const WIKIMEDIA = /(^|\.)wikimedia\.org$/;
const WIKIPEDIA = /(^|\.)wikipedia\.org$/;

/**
 * The image of a file page, from the call asking for page-sized thumbnails and the one asking for list-sized ones.
 * A file without a stated license is left out: the site could not credit it as required.
 */
export function toCommonsImage(page: FilePage | undefined, thumbnail: FilePage | undefined): WikimediaImage | null {
  const info = page?.imageinfo?.[0];
  const meta = info?.extmetadata ?? {};
  const imageUrl = httpsUrl(info?.thumburl, WIKIMEDIA);
  const pageUrl = httpsUrl(info?.descriptionurl, WIKIMEDIA);
  const license = plainText(meta.LicenseShortName?.value ?? '');
  if (!imageUrl || !pageUrl || !license) return null;
  return {
    imageUrl,
    thumbnailUrl: httpsUrl(thumbnail?.imageinfo?.[0]?.thumburl, WIKIMEDIA),
    credit: {
      from: 'commons',
      author: authorOf(meta.Artist?.value ?? ''),
      license,
      licenseUrl: httpsUrl(meta.LicenseUrl?.value),
      pageUrl,
    },
  };
}

/** A game's box: the non-free lead image of its English Wikipedia article, from the same two calls as for Commons. */
export function toCoverImage(page: FilePage | undefined, thumbnail: FilePage | undefined): WikimediaImage | null {
  const info = page?.imageinfo?.[0];
  const imageUrl = httpsUrl(info?.thumburl, WIKIMEDIA);
  const pageUrl = httpsUrl(info?.descriptionurl, WIKIPEDIA);
  if (!imageUrl || !pageUrl) return null;
  return { imageUrl, thumbnailUrl: httpsUrl(thumbnail?.imageinfo?.[0]?.thumburl, WIKIMEDIA), credit: { from: 'wikipedia', pageUrl } };
}
