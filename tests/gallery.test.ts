import { describe, expect, it } from 'vitest';
import { gallery, imageCaption, type GalleryEdition } from '../src/lib/gallery';
import type { EditionImage, ImageTag } from '../src/lib/sources';

const image = (tag: ImageTag, name: string): EditionImage => ({
  tag,
  url: `https://images.example/${name}.webp`,
  mediumUrl: `https://images.example/${name}-640.webp`,
  thumbnailUrl: `https://images.example/${name}-thumb.webp`,
  width: 1200,
  height: 900,
});

const edition = (editionKey: string, overrides: Partial<GalleryEdition> = {}): GalleryEdition => ({
  editionKey,
  publisher: null,
  languages: ['fr'],
  format: null,
  released: '2020-01-01',
  images: [image('box-front', `${editionKey}-front`)],
  ...overrides,
});

const urls = (editions: GalleryEdition[]) => gallery(editions).map((i) => i.url.replace('https://images.example/', ''));

describe('gallery', () => {
  it("should show the main edition's images in tag order, box front first", () => {
    const shuffled = edition('1', {
      images: [
        image('in-play', 'game-1'),
        image('box-3d', 'left'),
        image('contents', 'eclate'),
        image('box-back', 'back'),
        image('in-play', 'game-2'),
        image('box-front', 'front'),
        image('box-3d', 'right'),
      ],
    });
    expect(gallery([shuffled]).map((i) => i.tag)).toEqual(['box-front', 'box-3d', 'box-3d', 'box-back', 'contents', 'in-play', 'in-play']);
    expect(urls([shuffled])).toEqual(['front.webp', 'left.webp', 'right.webp', 'back.webp', 'eclate.webp', 'game-1.webp', 'game-2.webp']);
    expect(gallery([shuffled]).every((i) => i.other === null && i.editionKey === '1')).toBe(true);
  });

  it('starts with the 3D view, never the back, of a box without a front', () => {
    const noFront = edition('1', { images: [image('box-back', 'back'), image('contents', 'contents'), image('box-3d', 'box')] });
    expect(urls([noFront])).toEqual(['box.webp', 'back.webp', 'contents.webp']);
  });

  it('should take the images of an edition without a barcode', () => {
    const result = gallery([edition('mini', { ean: undefined })]);
    expect(result.map((i) => i.tag)).toEqual(['box-front']);
    expect(result[0]).toMatchObject({ editionKey: 'mini', other: null });
  });

  it('should prefer the French standard box, then the latest', () => {
    const editions = [
      edition('giant', { format: 'giant', released: '2025-01-01' }),
      edition('standard', { released: '2020-01-01' }),
      edition('english', { languages: ['en'], released: '2024-01-01' }),
    ];
    expect(gallery(editions)[0]).toMatchObject({ editionKey: 'standard', other: null });
  });

  it('should still pick a main edition when none is French', () => {
    const editions = [edition('old', { languages: ['de'], released: '2019-01-01' }), edition('new', { languages: ['de'], released: '2023-01-01' })];
    expect(gallery(editions)[0]).toMatchObject({ editionKey: 'new', other: null });
  });

  it('should add only the box front of every other edition, marked with what differs', () => {
    const editions = [
      edition('standard', { images: [image('box-front', 'front'), image('box-back', 'back')] }),
      edition('giant', { format: 'giant', images: [image('box-back', 'giant-back'), image('box-front', 'giant-front')] }),
    ];
    expect(urls(editions)).toEqual(['front.webp', 'back.webp', 'giant-front.webp']);
    expect(gallery(editions)[2]?.other).toEqual({ format: 'giant', languages: [], released: '2020-01-01' });
  });

  it('should ignore editions without images', () => {
    expect(gallery([edition('1', { images: [] }), edition('2')]).map((i) => i.editionKey)).toEqual(['2']);
    expect(gallery([edition('1', { images: [] })])).toEqual([]);
  });
});

describe('imageCaption', () => {
  const [front, back, giant, german] = gallery([
    edition('standard', { images: [image('box-front', 'front'), image('box-back', 'back')] }),
    edition('giant', { format: 'giant' }),
    edition('german', { languages: ['de'] }),
  ]);

  it('should name what the image shows, in the reader language', () => {
    expect(imageCaption(front!, 'fr')).toBe('Face de la boîte');
    expect(imageCaption(back!, 'en')).toBe('Box back');
  });

  it('should date a reprint that differs from the main box in neither format nor language', () => {
    const [, reprint] = gallery([edition('new', { released: '2021-02-15' }), edition('old', { released: '2016-09-01' })]);
    expect(imageCaption(reprint!, 'fr')).toBe('Face de la boîte · 2016');
  });

  it('should say what sets another box apart: its format, else its language', () => {
    expect(imageCaption(giant!, 'fr')).toBe('Face de la boîte · Géant');
    expect(imageCaption(german!, 'fr')).toBe('Face de la boîte · allemand');
  });
});

describe("gallery of a game whose images come from a publisher's website", () => {
  const own = [image('contents', 'contents'), image('box-3d', 'box')];

  it("should show the game's own images in tag order when no edition has any", () => {
    for (const editions of [[], [edition('1', { images: [] })]]) expect(gallery(editions, own).map((i) => i.tag)).toEqual(['box-3d', 'contents']);
  });

  it("should show the editions' images alone when they have some", () => {
    expect(gallery([edition('1')], own).map((i) => i.tag)).toEqual(['box-front']);
  });

  it("should say when the box is the publisher's current one, not the game's first edition", () => {
    const [box, contents] = gallery([], [{ ...image('box-front', 'box'), otherEdition: true }, image('contents', 'contents')]);
    expect(imageCaption(box!, 'fr')).toBe('Face de la boîte · édition actuelle');
    expect(imageCaption(box!, 'en')).toBe('Box front · current edition');
    expect(imageCaption(contents!, 'fr')).toBe('Contenu');
  });

  it("should name the language of a translated box, unless it is the reader's", () => {
    const [polish, reprint] = gallery(
      [],
      [
        { ...image('box-front', 'polish'), language: 'pl' },
        { ...image('box-3d', 'reprint'), language: 'pl', otherEdition: true },
      ],
    );
    expect(imageCaption(polish!, 'fr')).toBe('Face de la boîte · polonais');
    expect(imageCaption(reprint!, 'en')).toContain('Polish · current edition');
    const [french] = gallery([], [{ ...image('box-front', 'french'), language: 'fr' }]);
    expect(imageCaption(french!, 'fr')).toBe('Face de la boîte');
    expect(imageCaption(french!, 'en')).toBe('Box front · French');
  });
});
