import { describe, expect, it } from 'vitest';
import { FILTER_PARAMS } from '../src/lib/filters';
import { gameFactsJsonLd, gameMetaDescription, imageAlt, imageJsonLd, robotsTxt, sameAsPages, serializeJsonLd } from '../src/lib/seo';

describe('serializeJsonLd', () => {
  it('cannot close the surrounding script tag, even with a hostile game name', () => {
    const out = serializeJsonLd({ name: 'Foo</script><script>alert(1)</script>' });
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
  });

  it('escapes characters that break HTML or older JavaScript parsers', () => {
    expect(serializeJsonLd({ name: 'A & B\u2028\u2029' })).toBe('{"name":"A \\u0026 B\\u2028\\u2029"}');
  });

  it('stays valid JSON that decodes to the original data', () => {
    const data = { '@type': 'Game', name: 'Les <Aventuriers> & le Rail\u2028' };
    expect(JSON.parse(serializeJsonLd(data))).toEqual(data);
  });
});

describe('robotsTxt', () => {
  const lines = robotsTxt(new URL('https://ludilist.com')).split('\n');

  // Criteria always come first in a list address (see filtersQuery), so one rule per criterion is enough.
  it('should keep crawlers off every criterion of the game list, but not off its pages', () => {
    for (const param of FILTER_PARAMS) expect(lines).toContain(`Disallow: /*?${param}=`);
    expect(lines.some((l) => l.includes('page='))).toBe(false);
  });

  it('should keep crawlers off the API and announce the sitemap', () => {
    expect(lines).toContain('Disallow: /api/');
    expect(lines).toContain('Sitemap: https://ludilist.com/sitemap.xml');
  });
});

// Google's image metadata: creator, credit, copyright notice, license and where to get one (all optional fields).
describe('imageJsonLd', () => {
  const url = 'https://example.org/box.webp';

  it('should credit a Commons image to its author under its license, with its file page to license it', () => {
    const credit = {
      from: 'commons',
      author: 'Jane Doe',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:Box.jpg',
    } as const;
    expect(imageJsonLd(url, credit)).toEqual({
      '@type': 'ImageObject',
      contentUrl: url,
      creator: { '@type': 'Person', name: 'Jane Doe' },
      creditText: 'Jane Doe',
      copyrightNotice: 'Jane Doe',
      license: 'https://creativecommons.org/licenses/by-sa/4.0/',
      acquireLicensePage: 'https://commons.wikimedia.org/wiki/File:Box.jpg',
    });
  });

  it('should leave out the author and the license of a Commons image when the file does not state them', () => {
    const credit = {
      from: 'commons',
      author: null,
      license: 'Public domain',
      licenseUrl: null,
      pageUrl: 'https://commons.wikimedia.org/wiki/File:Box.jpg',
    } as const;
    expect(imageJsonLd(url, credit)).toEqual({
      '@type': 'ImageObject',
      contentUrl: url,
      acquireLicensePage: 'https://commons.wikimedia.org/wiki/File:Box.jpg',
    });
  });

  // Shown with its consent, all rights reserved: no license to point to, its page is where to ask.
  it("should credit a publisher's image to the publisher, without a license, and send to its page to ask for one", () => {
    const credit = { from: 'publisher', name: 'Éditions Exemple', pageUrl: 'https://www.editions-exemple.example/jeu/quarto' } as const;
    expect(imageJsonLd(url, credit)).toEqual({
      '@type': 'ImageObject',
      contentUrl: url,
      creator: { '@type': 'Organization', name: 'Éditions Exemple' },
      creditText: '© Éditions Exemple',
      copyrightNotice: '© Éditions Exemple',
      acquireLicensePage: 'https://www.editions-exemple.example/jeu/quarto',
    });
  });

  it("should credit a box from a shop's page to its publisher, without sending to the shop for a license", () => {
    const credit = { from: 'publisher', name: 'Éditions Exemple', pageUrl: 'https://boutique.example/quarto', fromShop: true } as const;
    expect(imageJsonLd(url, credit)).toMatchObject({ copyrightNotice: '© Éditions Exemple' });
    expect(imageJsonLd(url, credit)).not.toHaveProperty('acquireLicensePage');
  });

  it('should show a Wikipedia box as a bare address, without claiming a license or a creator', () => {
    expect(imageJsonLd(url, { from: 'wikipedia', pageUrl: 'https://en.wikipedia.org/wiki/File:Box.jpg' })).toBe(url);
    expect(imageJsonLd(url, null)).toBe(url);
  });
});

describe('sameAsPages', () => {
  it("should leave out a shop's page, which sells the game", () => {
    const sources = [
      { source: 'bgg', url: 'https://boardgamegeek.com/boardgame/1' },
      { source: 'ludilist', url: null },
      { source: 'shop-exemple', url: 'https://boutique.example/quarto' },
    ];
    expect(sameAsPages(sources)).toEqual(['https://boardgamegeek.com/boardgame/1']);
  });
});

describe('gameMetaDescription', () => {
  it('should list the facts of a complete game, after its name and year', () => {
    expect(gameMetaDescription('fr', { title: 'Quarto', year: 1991, players: '2', duration: '15 min', age: 'dès 8 ans' })).toBe(
      'Quarto (1991) : 2 joueurs, 15 min, dès 8 ans. Auteurs, éditeurs et liens utiles.',
    );
  });

  it('should leave out the facts a game does not have, instead of empty gaps', () => {
    expect(gameMetaDescription('en', { title: 'Azul', year: null, players: '2 to 4', duration: null, age: null })).toBe(
      'Azul: 2 to 4 players. Designers, publishers and useful links.',
    );
  });

  it('should still read as a sentence when no fact is known', () => {
    expect(gameMetaDescription('fr', { title: 'Naval War', year: null, players: null, duration: null, age: null })).toBe(
      'Naval War. Auteurs, éditeurs et liens utiles.',
    );
  });
});

describe('imageAlt', () => {
  it("should name the game and what the image shows, from the image's caption", () => {
    expect(imageAlt('fr', 'Quarto', 'Face de la boîte')).toBe('Quarto, face de la boîte');
  });

  it('should fall back to the game alone when the image has no caption', () => {
    expect(imageAlt('en', 'Azul', null)).toBe('Image of the game Azul');
  });
});

describe('gameFactsJsonLd', () => {
  const none = { minPlayers: null, maxPlayers: null, minPlaytime: null, maxPlaytime: null, minAge: null, eans: [], categories: [], mechanics: [], artists: [] };

  it('describes every fact the page shows, in schema.org terms', () => {
    const facts = gameFactsJsonLd({
      minPlayers: 2,
      maxPlayers: 4,
      minPlaytime: 30,
      maxPlaytime: 45,
      minAge: 8,
      eans: ['1234567890128'],
      categories: ['Abstrait', 'Puzzle'],
      mechanics: ['Pose de tuiles', 'Collection'],
      artists: ['Jeanne Martin'],
    });
    expect(facts).toEqual({
      numberOfPlayers: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 4 },
      timeRequired: 'PT45M',
      typicalAgeRange: '8-',
      audience: { '@type': 'PeopleAudience', suggestedMinAge: 8 },
      identifier: [{ '@type': 'PropertyValue', propertyID: 'GTIN-13', value: '1234567890128' }],
      genre: ['Abstrait', 'Puzzle'],
      keywords: 'Pose de tuiles, Collection',
      contributor: [{ '@type': 'Person', name: 'Jeanne Martin' }],
    });
  });

  it('leaves out every fact the game lacks', () => {
    expect(gameFactsJsonLd(none)).toEqual({});
  });

  it('takes a single player count or play time as both ends', () => {
    const facts = gameFactsJsonLd({ ...none, minPlayers: 2, minPlaytime: 90 });
    expect(facts.numberOfPlayers).toEqual({ '@type': 'QuantitativeValue', minValue: 2, maxValue: 2 });
    expect(facts.timeRequired).toBe('PT90M');
  });
});
