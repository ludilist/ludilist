import { describe, expect, it } from 'vitest';
import { mergeRecords } from '../scripts/lib/merge';
import type { SourceGame } from '../src/lib/sources';

const record = (overrides: Partial<SourceGame>): SourceGame => ({
  source: 'ludilist',
  externalId: '9209',
  name: 'Ticket to Ride',
  titles: {},
  yearPublished: null,
  minPlayers: null,
  maxPlayers: null,
  minPlaytime: null,
  maxPlaytime: null,
  minAge: null,
  imageUrl: null,
  thumbnailUrl: null,
  imageCredit: null,
  designers: [],
  artists: [],
  publishers: [],
  mechanics: [],
  categories: [],
  awards: [],
  rating: null,
  notability: null,
  crossIds: {},
  ...overrides,
});

describe('mergeRecords', () => {
  const ludilist = record({ source: 'ludilist', name: 'Ticket to Ride (Ludilist)', yearPublished: 2003, minAge: 8 });
  const wikidata = record({ source: 'wikidata', name: 'Ticket to Ride', yearPublished: 2004 });

  it('takes the value of the highest-priority source, whatever the order of the records', () => {
    for (const records of [
      [ludilist, wikidata],
      [wikidata, ludilist],
    ]) {
      const merged = mergeRecords(records);
      expect(merged.facts).toMatchObject({ yearPublished: 2003 });
      expect(merged.provenance).toMatchObject({ yearPublished: 'ludilist' });
    }
  });

  it('falls back to the next source when the preferred one has no value, and records where it came from', () => {
    const merged = mergeRecords([record({ source: 'ludilist' }), record({ source: 'wikidata', minAge: 8 })]);
    expect(merged.facts.minAge).toBe(8);
    expect(merged.provenance.minAge).toBe('wikidata');
  });

  it('puts the facts Ludilist checked by hand before Wikidata, but never takes its name, which only labels its entry', () => {
    const merged = mergeRecords([wikidata, ludilist]);
    expect(merged.facts).toMatchObject({ name: 'Ticket to Ride', yearPublished: 2003, minAge: 8 });
    expect(merged.provenance).toMatchObject({ name: 'wikidata', yearPublished: 'ludilist', minAge: 'ludilist' });
  });

  it('keeps both ends of a range from the same source', () => {
    const merged = mergeRecords([
      record({ source: 'wikidata', minPlayers: 2, maxPlayers: 5 }),
      record({ source: 'ludilist', minPlayers: 2, maxPlayers: null }),
    ]);
    expect(merged.facts).toMatchObject({ minPlayers: 2, maxPlayers: null });
    expect(merged.provenance.players).toBe('ludilist');
  });

  it('takes each list from the first source that has one', () => {
    const merged = mergeRecords([
      record({ source: 'ludilist', designers: [{ name: 'Alan Moon' }] }),
      record({ source: 'wikidata', designers: [{ name: 'Alan R. Moon', bggId: 9 }], artists: [{ name: 'Julien Delval' }] }),
    ]);
    expect(merged.lists).toMatchObject({ designers: [{ name: 'Alan Moon' }], artists: [{ name: 'Julien Delval' }] });
    expect(merged.provenance).toMatchObject({ designers: 'ludilist', artists: 'wikidata' });
  });

  it("lists Ludilist's original publisher first, then the next source's local editions, each publisher once", () => {
    const merged = mergeRecords([
      record({ source: 'ludilist', publishers: [{ name: 'Days of Wonder' }] }),
      record({
        source: 'wikidata',
        publishers: [
          { name: 'Asmodee', wikidata: 'Q1' },
          { name: 'days of wonder', wikidata: 'Q2' },
        ],
      }),
      record({ source: 'wikipedia-de', publishers: [{ name: 'Kosmos' }] }),
    ]);
    expect(merged.lists.publishers).toEqual([{ name: 'Days of Wonder' }, { name: 'Asmodee', wikidata: 'Q1' }]);
    expect(merged.provenance.publishers).toBe('ludilist');
  });

  it('chooses translated titles language by language', () => {
    const merged = mergeRecords([
      record({ source: 'ludilist', titles: { fr: 'Les Aventuriers du Rail (Ludilist)' } }),
      record({ source: 'wikidata', titles: { fr: 'Les Aventuriers du Rail', en: 'Ticket to Ride' } }),
    ]);
    expect(merged.titles).toEqual({ fr: 'Les Aventuriers du Rail (Ludilist)', en: 'Ticket to Ride' });
    expect(merged.provenance).toMatchObject({ 'title.fr': 'ludilist', 'title.en': 'wikidata' });
  });

  it('takes the notability from Wikidata, the only source that knows it', () => {
    const merged = mergeRecords([record({ source: 'ludilist' }), record({ source: 'wikidata', notability: 42 })]);
    expect(merged.facts.notability).toBe(42);
  });

  it('keeps an image with its own credit, never with the credit of another source', () => {
    const credit = {
      from: 'commons' as const,
      author: 'Matěj Baťha',
      license: 'CC BY-SA 3.0',
      licenseUrl: null,
      pageUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
    };
    const merged = mergeRecords([
      record({ source: 'wikidata', imageUrl: 'https://upload.wikimedia.org/box.jpg' }),
      record({ source: 'wikipedia-de', imageUrl: 'https://upload.wikimedia.org/a.jpg', imageCredit: credit }),
    ]);
    expect(merged.facts).toMatchObject({ imageUrl: 'https://upload.wikimedia.org/box.jpg', imageCredit: null });
  });

  describe('ratings', () => {
    const rating = { rank: 200, average: 7.4, bayesAverage: 7.3, usersRated: 90_000, weight: 1.8 };

    it('keeps one rating per rating site instead of merging them', () => {
      const merged = mergeRecords([record({ source: 'wikidata', rating }), record({ source: 'ludilist' })]);
      expect(merged.ratings).toEqual([{ source: 'wikidata', ...rating }]);
    });
  });

  describe('BoardGameGeek', () => {
    const bgg = record({
      source: 'bgg',
      name: 'Ticket to Ride',
      yearPublished: 2004,
      minPlayers: 2,
      maxPlayers: 5,
      designers: [{ name: 'Alan R. Moon', bggId: 9 }],
    });

    it('should rank BGG above Wikidata, whatever the order of the records', () => {
      for (const records of [
        [bgg, record({ source: 'wikidata', yearPublished: 2005, designers: [{ name: 'Alan Moon' }] })],
        [record({ source: 'wikidata', yearPublished: 2005, designers: [{ name: 'Alan Moon' }] }), bgg],
      ]) {
        const merged = mergeRecords(records);
        expect(merged.facts.yearPublished).toBe(2004);
        expect(merged.lists.designers).toEqual([{ name: 'Alan R. Moon', bggId: 9 }]);
        expect(merged.provenance).toMatchObject({ yearPublished: 'bgg', designers: 'bgg' });
      }
    });

    it("should keep the facts Ludilist checked before BGG's", () => {
      const merged = mergeRecords([bgg, record({ source: 'ludilist', yearPublished: 2003 })]);
      expect(merged.provenance.yearPublished).toBe('ludilist');
    });

    it("should keep a publisher catalogue's box facts before BGG's, and BGG's name before the catalogue's", () => {
      const merged = mergeRecords([bgg, record({ source: 'catalogue-exemple', name: 'LES AVENTURIERS DU RAIL', minPlayers: 2, maxPlayers: 4 })]);
      expect(merged.facts).toMatchObject({ name: 'Ticket to Ride', maxPlayers: 4 });
      expect(merged.provenance).toMatchObject({ name: 'bgg', players: 'catalogue-exemple' });
    });

    it("should keep BGG's rating apart from the others", () => {
      const rating = { rank: 200, average: 7.4, bayesAverage: 7.3, usersRated: 90_000, weight: 1.8 };
      expect(mergeRecords([record({ source: 'wikidata' }), record({ source: 'bgg', rating })]).ratings).toEqual([{ source: 'bgg', ...rating }]);
    });
  });

  describe('publisher catalogues', () => {
    const wikidata = record({
      source: 'wikidata',
      yearPublished: 2004,
      minPlayers: 2,
      maxPlayers: 5,
      minPlaytime: 30,
      maxPlaytime: 60,
      minAge: 8,
      designers: [{ name: 'Alan R. Moon' }],
    });
    const catalogue = record({
      source: 'catalogue-exemple',
      name: 'LES AVENTURIERS DU RAIL',
      minPlayers: 2,
      maxPlayers: 4,
      minPlaytime: 45,
      maxPlaytime: null,
      minAge: 10,
      designers: [{ name: 'A. R. Moon' }],
      artists: [{ name: 'Julien Delval' }],
    });

    it('should take players, play time and age from the catalogue over Wikidata and Ludilist, as printed on the box', () => {
      const merged = mergeRecords([wikidata, record({ source: 'ludilist', minPlayers: 1, maxPlayers: 6, minAge: 6 }), catalogue]);
      expect(merged.facts).toMatchObject({ minPlayers: 2, maxPlayers: 4, minPlaytime: 45, maxPlaytime: null, minAge: 10 });
      expect(merged.provenance).toMatchObject({ players: 'catalogue-exemple', playtime: 'catalogue-exemple', minAge: 'catalogue-exemple' });
    });

    it('should keep the name and the designers of Wikidata, and fill only the lists Wikidata lacks', () => {
      const merged = mergeRecords([catalogue, wikidata]);
      expect(merged.facts.name).toBe('Ticket to Ride');
      expect(merged.lists.designers).toEqual([{ name: 'Alan R. Moon' }]);
      expect(merged.lists.artists).toEqual([{ name: 'Julien Delval' }]);
      expect(merged.provenance).toMatchObject({ name: 'wikidata', designers: 'wikidata', artists: 'catalogue-exemple' });
    });

    it('should rank a catalogue above the infoboxes for the other fields', () => {
      const merged = mergeRecords([record({ source: 'wikipedia-de', artists: [{ name: 'Cyrille Daujean' }] }), catalogue]);
      expect(merged.provenance.artists).toBe('catalogue-exemple');
    });

    it('should gather the barcodes of every catalogue, each once', () => {
      const merged = mergeRecords([
        { ...catalogue, eans: ['3000000000150', '3000000000190'] },
        record({ source: 'catalogue-autre-exemple', eans: ['3000000000150', '3000000000200'] }),
        wikidata,
      ]);
      expect(merged.eans).toEqual(['3000000000150', '3000000000190', '3000000000200']);
    });

    it('should choose between two catalogues the same way whatever their order', () => {
      const other = record({ source: 'catalogue-autre-exemple', minPlayers: 2, maxPlayers: 5 });
      expect(mergeRecords([catalogue, other]).provenance.players).toBe(mergeRecords([other, catalogue]).provenance.players);
    });
  });

  it('prefers a fact Ludilist checked to an infobox, and an infobox to nothing', () => {
    const merged = mergeRecords([
      record({ source: 'wikipedia-en', yearPublished: 2004, minAge: 8 }),
      record({ source: 'wikipedia-de', yearPublished: 2005, minAge: 10 }),
      record({ source: 'ludilist', yearPublished: 2003 }),
    ]);
    expect(merged.facts).toMatchObject({ yearPublished: 2003, minAge: 10 });
    expect(merged.provenance).toMatchObject({ yearPublished: 'ludilist', minAge: 'wikipedia-de' });
  });

  it("takes an expansion's base game from the first source that names one, and cites it", () => {
    const merged = mergeRecords([record({ source: 'catalogue-exemple', expansionOf: 'Q2' }), record({ source: 'wikidata', expansionOf: 'Q1' })]);
    expect(merged.facts.expansionOf).toBe('Q1');
    expect(merged.provenance.baseGame).toBe('wikidata');
  });

  it('leaves a game without a base game when no source names one', () => {
    const merged = mergeRecords([record({ source: 'wikidata' })]);
    expect(merged.facts.expansionOf).toBeUndefined();
    expect(merged.provenance.baseGame).toBeUndefined();
  });

  it('should gather the editions of every source, one per edition key, described by the highest-priority source', () => {
    const merged = mergeRecords([
      record({
        source: 'catalogue-other',
        editions: [
          { editionKey: '2', ean: '2', title: 'Other box', languages: ['de'] },
          { editionKey: '1', ean: '1', title: 'Other', languages: ['en'] },
        ],
      }),
      record({ source: 'catalogue-exemple', editions: [{ editionKey: '1', ean: '1', title: 'Exemple box', languages: ['fr'], format: 'mini' }] }),
    ]);

    expect(merged.editions).toEqual([
      { editionKey: '1', ean: '1', title: 'Exemple box', languages: ['fr'], format: 'mini', source: 'catalogue-exemple' },
      { editionKey: '2', ean: '2', title: 'Other box', languages: ['de'], source: 'catalogue-other' },
    ]);
  });

  it('should keep two editions without a barcode as two editions', () => {
    const merged = mergeRecords([
      record({
        source: 'catalogue-exemple',
        editions: [
          { editionKey: 'mini', title: 'Mini', languages: [] },
          { editionKey: 'grand-format', title: 'Grand format', languages: [] },
        ],
      }),
    ]);

    expect(merged.editions.map((e) => e.editionKey)).toEqual(['grand-format', 'mini']);
  });

  it("should take the image from the publisher's catalogue before Wikidata's, but keep Wikidata's when the catalogue has none", () => {
    const wikidata = record({ source: 'wikidata', externalId: 'Q1', imageUrl: 'https://upload.wikimedia.org/box.jpg' });
    const credit = { from: 'publisher' as const, name: 'Éditions Exemple', pageUrl: null };
    const withImage = record({ source: 'catalogue-exemple', externalId: 'Q1', imageUrl: 'https://images.example/front.webp', imageCredit: credit });
    expect(mergeRecords([wikidata, withImage]).facts.imageUrl).toBe('https://images.example/front.webp');
    expect(mergeRecords([wikidata, withImage]).provenance.image).toBe('catalogue-exemple');
    expect(mergeRecords([wikidata, record({ source: 'catalogue-exemple', externalId: 'Q1' })]).facts.imageUrl).toBe('https://upload.wikimedia.org/box.jpg');
  });

  describe("images read on a publisher's website", () => {
    const image = (tag: 'box-3d' | 'contents') => ({
      tag,
      url: `https://images.example/${tag}.webp`,
      mediumUrl: `https://images.example/${tag}-640.webp`,
      thumbnailUrl: `https://images.example/${tag}-thumb.webp`,
      width: 1200,
      height: 900,
    });
    const images = [image('box-3d'), image('contents')];
    const wikidata = record({ source: 'wikidata', name: 'Exemple', imageUrl: 'https://upload.wikimedia.org/box.jpg' });
    const site = record({ source: 'site-exemple', name: 'EXEMPLE (site)', imageUrl: images[0]!.url, images });

    it('should come before the images of Wikipedia and Commons', () => {
      const merged = mergeRecords([wikidata, site]);
      expect(merged.provenance.image).toBe('site-exemple');
      expect(merged.facts.imageUrl).toBe('https://images.example/box-3d.webp');
      expect(merged.images).toEqual(images);
    });

    it('should come after the images of a catalogue', () => {
      const merged = mergeRecords([wikidata, site, record({ source: 'catalogue-exemple', imageUrl: 'https://images.example/front.webp' })]);
      expect(merged.provenance.image).toBe('catalogue-exemple');
      expect(merged.images).toBeUndefined();
    });

    it('should be all that the website gives', () => {
      for (const other of ['wikidata', 'wikipedia-fr', 'catalogue-exemple'] as const)
        expect(mergeRecords([site, record({ source: other, name: 'Exemple' })]).provenance.name).toBe(other);
    });

    it("should come before a shop's box, which shows only on a game without any other image", () => {
      const shop = record({ source: 'shop-exemple', name: 'EXEMPLE (shop)', imageUrl: 'https://images.example/shop.webp', images: [image('box-3d')] });
      for (const other of [site, wikidata, record({ source: 'wikipedia-fr', imageUrl: 'https://upload.wikimedia.org/photo.jpg' })])
        expect(mergeRecords([shop, other]).provenance.image).toBe(other.source);
      const alone = mergeRecords([shop, record({ source: 'bgg', name: 'Exemple' })]);
      expect(alone.provenance).toMatchObject({ image: 'shop-exemple', name: 'bgg' });
      expect(alone.images).toEqual([image('box-3d')]);
    });

    it('should leave the merge of every other game as it was, so that its last change does not move', () => {
      expect('images' in mergeRecords([wikidata])).toBe(false);
    });
  });
});
