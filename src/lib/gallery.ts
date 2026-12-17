import { t, type Locale } from '../i18n';
import { IMAGE_TAGS, type EditionFormat, type EditionImage } from './sources';

/** How wide a sticker of the image pile is drawn, for `sizes`: about a column on wide screens, nearly the width of a phone. */
export const STICKER_SIZES = '(min-width: 1024px) 30rem, 88vw';

/** What the gallery needs to know of an edition. */
export type GalleryEdition = {
  editionKey: string;
  ean?: string | null;
  publisher: string | null;
  languages: string[];
  format: EditionFormat | null;
  released: string | null;
  images: EditionImage[];
};

/**
 * An image of the gallery; `other` says what sets its box apart, null for the main box's images: its format, its
 * languages when they differ from the main box's (else none), and its release.
 */
export type GalleryImage = EditionImage & {
  /** Null for an image of the game itself, whose source does not tell its editions apart. */
  editionKey: string | null;
  publisher: string | null;
  other: { format: EditionFormat | null; languages: string[]; released: string | null } | null;
};

/** The box a French reader most likely has: French, then the standard format, then the latest. */
const mainFirst = (a: GalleryEdition, b: GalleryEdition) =>
  Number(b.languages.includes('fr')) - Number(a.languages.includes('fr')) ||
  Number(b.format === null) - Number(a.format === null) ||
  (b.released ?? '').localeCompare(a.released ?? '') ||
  a.editionKey.localeCompare(b.editionKey);

const byTag = (images: EditionImage[]) => [...images].sort((a, b) => IMAGE_TAGS.indexOf(a.tag) - IMAGE_TAGS.indexOf(b.tag));

/**
 * A game's images, built from its editions: every image of its main box in tag order (box front first), then the box
 * front of each other box. Kept per edition in the data, so an edition can one day show its own. `own` holds the images
 * of the game itself, read on its publisher's website: shown when no edition has any.
 */
export function gallery(editions: GalleryEdition[], own: EditionImage[] = []): GalleryImage[] {
  const [main, ...others] = editions.filter((e) => e.images.length > 0).sort(mainFirst);
  if (!main) return byTag(own).map((img) => ({ ...img, editionKey: null, publisher: null, other: null }));
  return [
    ...byTag(main.images).map((img) => ({ ...img, editionKey: main.editionKey, publisher: main.publisher, other: null })),
    ...others.flatMap((e) => {
      const front = e.images.find((img) => img.tag === 'box-front');
      const languages = e.languages.join() === main.languages.join() ? [] : e.languages;
      return front ? [{ ...front, editionKey: e.editionKey, publisher: e.publisher, other: { format: e.format, languages, released: e.released } }] : [];
    }),
  ];
}

/**
 * What an image shows ("Face de la boîte"), and for another box what sets it apart: its format, else its languages, else
 * its year; or that it is the publisher's current edition, or a translation in another language than the reader's.
 */
export function imageCaption(image: GalleryImage, locale: Locale): string {
  const tag = t(locale, `game.imageTag.${image.tag}`);
  const languages = new Intl.DisplayNames([locale], { type: 'language' });
  if (!image.other) {
    const translation = image.language && image.language !== locale ? languages.of(image.language) : undefined;
    return [tag, translation, image.otherEdition && t(locale, 'game.currentEdition')].filter(Boolean).join(' · ');
  }
  const { format, released } = image.other;
  const apart = format
    ? t(locale, `edition.format.${format}`)
    : image.other.languages.length > 0
      ? new Intl.ListFormat(locale, { type: 'conjunction' }).format(image.other.languages.map((code) => languages.of(code) ?? code))
      : released?.slice(0, 4);
  return apart ? `${tag} · ${apart}` : tag;
}
