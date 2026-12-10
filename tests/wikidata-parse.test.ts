import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  countryCode,
  coverArticles,
  englishTitle,
  expansionItems,
  imageFile,
  isPublishedGame,
  onlyItems,
  referencedIds,
  toPublisherFacts,
  toSourceGame,
  unambiguousPairs,
  type WikidataEntity,
} from '../src/lib/wikidata/parse';

// Real Wikidata entities (CC0), trimmed to the properties Ludilist reads.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/wikidata-entities.json', import.meta.url), 'utf8')) as {
  games: Record<string, WikidataEntity>;
  refs: Record<string, WikidataEntity>;
};
const refs = new Map(Object.entries(fixture.refs));
const game = (qid: string, bggId = '1') => toSourceGame(fixture.games[qid]!, refs, bggId);

describe('toSourceGame', () => {
  it('reads facts, titles, credits and the BGG id of a game', () => {
    expect(game('Q228308', '9209')).toEqual({
      source: 'wikidata',
      externalId: 'Q228308',
      name: 'Ticket to Ride',
      titles: { fr: 'Les Aventuriers du Rail', en: 'Ticket to Ride' },
      yearPublished: 2004,
      minPlayers: 2,
      maxPlayers: 5,
      minPlaytime: 30,
      maxPlaytime: 60,
      minAge: 8,
      imageUrl: null,
      thumbnailUrl: null,
      imageCredit: null,
      designers: [{ name: 'Alan R. Moon', bggId: 9, wikidata: 'Q431402' }],
      artists: [],
      publishers: [
        { name: 'Days of Wonder', bggId: 1027, wikidata: 'Q509534' },
        { name: 'Bandai', bggId: 934, wikidata: 'Q507269' },
      ],
      mechanics: [],
      categories: [],
      awards: [],
      rating: null,
      notability: 3,
      crossIds: { bgg: '9209' },
    });
  });

  it('takes the image (P18) with its credit from the images fetched on Commons', () => {
    const credit = {
      from: 'commons' as const,
      author: 'Matěj Baťha',
      license: 'CC BY-SA 3.0',
      licenseUrl: null,
      pageUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
    };
    const images = new Map([['Deskohraní 08-09-27 212.jpg', { imageUrl: 'https://thumb.wikimedia.org/500px-a.jpg', thumbnailUrl: null, credit }]]);
    expect(imageFile(fixture.games.Q228308!)).toBe('Deskohraní 08-09-27 212.jpg');
    expect(toSourceGame(fixture.games.Q228308!, refs, '9209', images)).toMatchObject({
      imageUrl: 'https://thumb.wikimedia.org/500px-a.jpg',
      thumbnailUrl: null,
      imageCredit: credit,
    });
  });

  it('shows the box from the English Wikipedia article before the Commons image', () => {
    const photo = {
      imageUrl: 'https://thumb.wikimedia.org/500px-photo.jpg',
      thumbnailUrl: null,
      credit: { from: 'commons' as const, author: null, license: 'CC0', licenseUrl: null, pageUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg' },
    };
    const box = {
      imageUrl: 'https://upload.wikimedia.org/box.jpg',
      thumbnailUrl: null,
      credit: { from: 'wikipedia' as const, pageUrl: 'https://en.wikipedia.org/wiki/File:Box.jpg' },
    };
    const entity = fixture.games.Q228308!;
    const images = new Map([['Deskohraní 08-09-27 212.jpg', photo]]);
    expect(englishTitle(entity)).toBe('Ticket to Ride (board game)');
    expect(toSourceGame(entity, refs, '9209', images, new Map([['Ticket to Ride (board game)', box]]))?.imageUrl).toBe(box.imageUrl);
    expect(toSourceGame(entity, refs, '9209', images, new Map())?.imageUrl).toBe(photo.imageUrl);
  });

  it('does not look up the box of a game whose rights holder asked for its removal', () => {
    const entities = [fixture.games.Q228308!, fixture.games.Q3432672!];
    expect(coverArticles(entities, new Set())).toEqual(['Ticket to Ride (board game)']);
    expect(coverArticles(entities, new Set(['Q228308']))).toEqual([]);
  });

  describe('with statements the fixtures lack', () => {
    const to = (value: unknown) => ({ rank: 'normal' as const, mainsnak: { snaktype: 'value', datavalue: { value } } });
    const entity = (id: string, claims: WikidataEntity['claims']): WikidataEntity => ({ id, labels: { en: { value: `Label ${id}` } }, claims });
    const read = (claims: WikidataEntity['claims'], names: Record<string, string> = {}) =>
      toSourceGame(
        entity('Q1', claims),
        new Map(Object.entries(names).map(([id, name]) => [id, { id, labels: { en: { value: name } }, claims: {} }])),
        null,
        new Map(),
        new Map(),
        { mechanic: { Q10: 'Cooperative Game' }, category: { Q11: 'Fantasy' } },
      );

    it('reads artists and awards, leaving out selections of candidates', () => {
      const game = read(
        { P110: [to({ id: 'Q20' })], P166: [to({ id: 'Q21' }), to({ id: 'Q22' }), to({ id: 'Q23' })] },
        { Q20: 'Beth Sobel', Q21: 'Spiel des Jahres', Q22: 'Connoisseur Game of the Year – Recommendation List', Q23: 'BoardGameGeek Hall of Fame' },
      );
      expect(game?.artists).toEqual([{ name: 'Beth Sobel', bggId: null, wikidata: 'Q20' }]);
      expect(game?.awards).toEqual([{ name: 'Spiel des Jahres' }]);
    });

    it('names the genres Ludilist knows', () => {
      const game = read({ P136: [to({ id: 'Q10' }), to({ id: 'Q11' }), to({ id: 'Q99' })] });
      expect(game).toMatchObject({ mechanics: [{ name: 'Cooperative Game' }], categories: [{ name: 'Fantasy' }] });
    });

    it('takes the inception year only when there is no publication date', () => {
      const year = (y: number) => to({ time: `+${y}-00-00T00:00:00Z`, precision: 9 });
      expect(read({ P571: [year(1990)] })?.yearPublished).toBe(1990);
      expect(read({ P571: [year(1990)], P577: [year(1995)] })?.yearPublished).toBe(1995);
    });

    it('takes for published an item another directory lists, or one with a date and a Wikimedia page', () => {
      const date = { P577: [to({ time: '+1990-00-00T00:00:00Z', precision: 9 })] };
      expect(isPublishedGame(entity('Q1', { P3528: [to('123')] }))).toBe(true);
      expect(isPublishedGame({ ...entity('Q1', date), sitelinks: { dewiki: { title: 'A' } } })).toBe(true);
      expect(isPublishedGame(entity('Q1', date))).toBe(false);
      expect(isPublishedGame({ ...entity('Q1', {}), sitelinks: { dewiki: { title: 'A' } } })).toBe(false);
    });

    it('states no BGG id for an item without one', () => expect(read({})?.crossIds).toEqual({}));

    it('should name the base game of an expansion (P8646), and none for a game', () => {
      expect(read({ P8646: [to({ id: 'Q30' })] })?.expansionOf).toBe('Q30');
      expect(read({})).not.toHaveProperty('expansionOf');
    });
  });

  it('counts an item without any Wikipedia article as the least known', () => {
    expect(game('Q3432672')?.notability).toBe(0);
  });

  it('converts a play time given in hours into minutes', () => {
    expect(game('Q3432672')).toMatchObject({ minPlaytime: 120, maxPlaytime: 120 });
  });

  it('rounds a play time to the minute', () => {
    const hour = 'http://www.wikidata.org/entity/Q25235';
    const claim = (amount: string) => ({ rank: 'normal' as const, mainsnak: { snaktype: 'value', datavalue: { value: { amount, unit: hour } } } });
    const entity = { id: 'Q1', labels: { en: { value: 'Golf' } }, claims: { P2047: [claim('+0.625'), claim('+1.25')] } };
    expect(toSourceGame(entity, refs, '1')).toMatchObject({ minPlaytime: 38, maxPlaytime: 75 });
  });

  it('keeps a person or publisher without BGG id, a publisher with its item', () => {
    expect(game('Q3432672')?.publishers).toEqual([{ name: 'Eagle Games', bggId: null, wikidata: 'Q4120670' }]);
  });

  it('ignores deprecated statements', () => {
    expect(game('Q11413')).toMatchObject({ minPlayers: null, maxPlayers: 2 });
  });

  it('prefers the statements marked as preferred', () => {
    expect(game('Q42576328')?.yearPublished).toBe(2012);
  });

  it('falls back to another language for the name when there is no English label', () => {
    expect(game('Q60773519')).toMatchObject({ name: 'Everdell', titles: {} });
  });

  describe('name without English label', () => {
    const named = (labels: Record<string, string>) =>
      toSourceGame({ id: 'Q1', labels: Object.fromEntries(Object.entries(labels).map(([l, value]) => [l, { value }])), claims: {} }, refs, '1')?.name;

    it('takes the multilingual default label first', () => {
      expect(named({ ja: 'エバーデール', mul: 'Everdell' })).toBe('Everdell');
    });

    it('then the label of a language the site is open in', () => {
      expect(named({ ja: 'エバーデール', fr: 'Les Aventuriers du Rail' })).toBe('Les Aventuriers du Rail');
    });

    it('then any label in the Latin alphabet, readable in every open language', () => {
      expect(named({ ja: 'エバーデール', uk: 'Острів духів', pt: 'Ilha dos Espíritos' })).toBe('Ilha dos Espíritos');
    });

    it('keeps a label in another alphabet as a last resort', () => {
      expect(named({ ru: 'Я твоя понимай' })).toBe('Я твоя понимай');
    });

    it("applies the same choice to designers and publishers, and keeps the designer's item, which tells namesakes apart", () => {
      const designer = { id: 'Q900', labels: { ja: { value: 'カナイセイジ' }, mul: { value: 'Seiji Kanai' } }, claims: {} };
      const claim = { rank: 'normal' as const, mainsnak: { snaktype: 'value', datavalue: { value: { id: 'Q900' } } } };
      const game = { id: 'Q1', labels: { en: { value: 'Love Letter' } }, claims: { P287: [claim] } };
      expect(toSourceGame(game, new Map([['Q900', designer]]), '1')?.designers).toEqual([{ name: 'Seiji Kanai', bggId: null, wikidata: 'Q900' }]);
    });
  });

  it('skips an entity without any label', () => {
    expect(toSourceGame({ id: 'Q1', labels: {}, claims: {} }, refs, '1')).toBeNull();
  });
});

describe('referencedIds', () => {
  it('lists the people and publishers a game points to, once each', () => {
    const ids = referencedIds(fixture.games.Q228308!);
    expect(ids).toContain('Q431402');
    expect(ids).toContain('Q509534');
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('onlyItems', () => {
  const todo = [
    { item: 'Q1', bggId: '10' },
    { item: 'Q2', bggId: null },
    { item: 'Q3', bggId: '30' },
  ];

  it('should keep only the requested items, in the order of the list, with their BGG id', () => {
    expect(onlyItems(todo, ['Q3', 'Q1']).items).toEqual([
      { item: 'Q1', bggId: '10' },
      { item: 'Q3', bggId: '30' },
    ]);
  });

  it('should report the requested items that are not board games on Wikidata', () => {
    expect(onlyItems(todo, ['Q2', 'Q9']).missing).toEqual(['Q9']);
  });
});

describe('unambiguousPairs', () => {
  it('keeps only items with exactly one BGG id that no other item shares', () => {
    const { pairs, skipped } = unambiguousPairs([
      { item: 'Q1', bggId: '10' },
      { item: 'Q2', bggId: '20' },
      { item: 'Q2', bggId: '21' },
      { item: 'Q3', bggId: '30' },
      { item: 'Q4', bggId: '30' },
    ]);
    expect(pairs).toEqual([{ item: 'Q1', bggId: '10' }]);
    expect(skipped).toBe(3);
  });
});

describe('expansionItems', () => {
  it('should keep the expansions not listed as games, each with its BGG id only when it is its own', () => {
    const items = expansionItems(
      [
        { item: 'Q1', bggId: '10' },
        { item: 'Q2', bggId: null },
        { item: 'Q3', bggId: '30' },
        { item: 'Q3', bggId: '31' },
        { item: 'Q4', bggId: '40' },
      ],
      new Set(['Q4']),
    );
    expect(items).toEqual([
      { item: 'Q1', bggId: '10' },
      { item: 'Q2', bggId: null },
      { item: 'Q3', bggId: null },
    ]);
  });
});

describe('toPublisherFacts', () => {
  const claim = (value: unknown, rank: 'normal' | 'preferred' | 'deprecated' = 'normal') => ({ rank, mainsnak: { snaktype: 'value', datavalue: { value } } });
  const time = (year: number, precision = 9) => ({ time: `+${year}-01-01T00:00:00Z`, precision });

  it('should read the country, dates, website, group, articles and logo of a publisher', () => {
    const entity = {
      id: 'Q881194',
      labels: { en: { value: 'Franckh-Kosmos' } },
      claims: {
        P17: [claim({ id: 'Q183' })],
        P571: [claim(time(1822))],
        P856: [claim('https://www.kosmos.de/')],
        P749: [claim({ id: 'Q1' })],
        P154: [claim('Kosmos Logo.svg')],
      },
      sitelinks: { dewiki: { title: 'Franckh-Kosmos' }, frwiki: { title: 'Kosmos (éditeur)' } },
    };
    expect(toPublisherFacts(entity)).toEqual({
      country: 'Q183',
      founded: 1822,
      dissolved: null,
      website: 'https://www.kosmos.de/',
      parent: 'Q1',
      wikipedia: { fr: 'Kosmos (éditeur)' },
      logoFile: 'Kosmos Logo.svg',
    });
  });

  it('should leave out a date known only to the decade and an address that is no web page', () => {
    const entity = { id: 'Q1', labels: {}, claims: { P571: [claim(time(1880, 8))], P576: [claim(time(1998))], P856: [claim('ftp://example.org')] } };
    expect(toPublisherFacts(entity)).toMatchObject({ founded: null, dissolved: 1998, website: null });
  });
});

describe('countryCode', () => {
  it('should give the ISO code of a country, and nothing for another code', () => {
    const country = (code: string) => ({
      id: 'Q183',
      labels: {},
      claims: { P297: [{ rank: 'normal' as const, mainsnak: { snaktype: 'value', datavalue: { value: code } } }] },
    });
    expect(countryCode(country('DE'))).toBe('DE');
    expect(countryCode(country('de'))).toBeNull();
  });
});
