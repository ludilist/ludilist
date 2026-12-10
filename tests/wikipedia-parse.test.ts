import { describe, expect, it } from 'vitest';
import { parseAge, parseCompanies, parseNames, parsePlayers, parsePlaytime, parseYear, showsGame, toSourceGame } from '../src/lib/wikipedia/parse';

describe('parseYear', () => {
  it.each([
    ['2017', 2017],
    ['1982, 1986, 1988, 1996, 2024', 1982],
    ['1997<br /> 2010', 1997],
    ['{{Start date and age|df=n|1963}}', 1963],
    ['{{start date and age|March 8, 2019}}', 2019],
    ['1997–present', 1997],
    ['[[2017 en jeu|2017]]', 2017],
  ])('%s', (value, year) => expect(parseYear(value)).toBe(year));

  it.each(['vers 1880', 'About 1890–1915', 'ca. 1900', 'um 1920', 'before 1890', '1980s', '1990er', '19th century to 1950', 'XIXe siècle, 1890', 'unbekannt'])(
    '%s: unknown',
    (value) => expect(parseYear(value)).toBeNull(),
  );
});

describe('parsePlayers', () => {
  it.each([
    ['2–4', [2, 4]],
    ['2 bis 4', [2, 4]],
    ['3 to 6', [3, 6]],
    ['2&nbsp;à&nbsp;4', [2, 4]],
    ['2–4 players', [2, 4]],
    ['[[Two-player game|2]]', [2, 2]],
    ['2 bis 4 (5 in der Neuauflage 2024)', [2, 4]],
    ['3 bis 4\n(2 bis 6 mit Erweiterungen)', [3, 4]],
    ['2 oder 3', [2, 3]],
  ])('%s', (value, players) => expect(parsePlayers(value)).toEqual(players));

  it.each(['2–4 bzw. 2–6', '2–4, 6', '2 oder 4', '2+', '2 et plus', '{{ubl|1–5|1–7}}', '4–2', '2 teams', '0', ''])('%s: unknown', (value) =>
    expect(parsePlayers(value)).toBeNull(),
  );
});

describe('parsePlaytime', () => {
  it.each([
    ['30–45 Minuten', [30, 45]],
    ['50 – 60 Min.', [50, 60]],
    ['ca. 75 Minuten', [75, 75]],
    ['env. 60 à 120 minutes', [60, 120]],
    ['~ 30 minutes', [30, 30]],
    ['{{unité|20|minutes}}', [20, 20]],
    ['2 bis 6 Stunden', [120, 360]],
    ['2 to 4 hours', [120, 240]],
    ['de 30 à 45 minutes', [30, 45]],
    ['{{nombre|15|minutes}}', [15, 15]],
    ['1 h', [60, 60]],
    ['1,5 Stunden', [90, 90]],
    ['30 minutes to 2 hours', [30, 120]],
    ['1 hour and 30 minutes', [90, 90]],
    ['90 minutes (standard)', [90, 90]],
  ])('%s', (value, playtime) => expect(parsePlaytime(value)).toEqual(playtime));

  it.each(['variable', '< 60 minutes', '60–180+ minutes', '20 Minuten pro Spieler', 'Informal games: less than 30 minutes.', '45', '10 Tage'])(
    '%s: unknown',
    (value) => expect(parsePlaytime(value)).toBeNull(),
  );
});

describe('parseAge', () => {
  it.each([
    ['ab 8 Jahren', 8],
    ['ab 8', 8],
    ['10', 10],
    ['14+', 14],
    ['8 +', 8],
    ['8 and up', 8],
    ['8 years and up', 8],
    ['10 to adult', 10],
    ['12 years old', 12],
    ['à partir de 7 ans', 7],
    ['8–99 Jahre', 8],
    ['12+ years', 12],
    ['Ages 8 and up', 8],
    ['12 and above', 12],
    ['5–adult', 5],
  ])('%s', (value, age) => expect(parseAge(value)).toBe(age));

  it.each(['6–10 (Junior), 12+', 'adults', '0', '99', 'ab 6/8 Jahren'])('%s: unknown', (value) => expect(parseAge(value)).toBeNull());
});

describe('parseNames', () => {
  it.each([
    ['[[Klaus Teuber]]', ['Klaus Teuber']],
    ['[[Michael Menzel (Illustrator)|Michael Menzel]] (Ausgabe 2010)', ['Michael Menzel']],
    ['Philippe Guérin<br/>Chris Quilliams', ['Philippe Guérin', 'Chris Quilliams']],
    ['[[A. Smith]], [[B. Jones]]', ['A. Smith', 'B. Jones']],
    ['{{ubl|[[A. Smith]]|[[B. Jones]]}}', ['A. Smith', 'B. Jones']],
    ['* [[A. Smith]]\n* [[B. Jones]]', ['A. Smith', 'B. Jones']],
    ['[[Plan B Games]]/[[Next Move]]', ['Plan B Games', 'Next Move']],
    ['[[eggertspiele]]', ['eggertspiele']],
    ['[[Franckh-Kosmos|Kosmos]]<br />u.&nbsp;a.', ['Kosmos']],
    ["''[[Days of Wonder]]''", ['Days of Wonder']],
    ['[[Kosmos]], [[Kosmos]]', ['Kosmos']],
  ])('%s', (value, names) => expect(parseNames(value, 'company')).toEqual(names));

  it('leaves out what a comma cuts from a name', () => {
    expect(parseNames('Greater Than Games, LLC / [[Pegasus Spiele]]', 'company')).toEqual(['Greater Than Games', 'Pegasus Spiele']);
    expect(parseNames('T.F. Erickson, Jr.', 'person')).toEqual(['T.F. Erickson']);
  });

  it('drops a connector left at the end of a line', () =>
    expect(parseNames('Wolfgang Scheit und<br />Michael Ende', 'person')).toEqual(['Wolfgang Scheit', 'Michael Ende']));

  it('takes a lone word for a person only when it is linked', () => {
    expect(parseNames('[[Naïade]]', 'person')).toEqual(['Naïade']);
    expect(parseNames('Atelier Krüger, Düsseldorf', 'person')).toEqual(['Atelier Krüger']);
  });

  it('leaves out a couple linked as one person', () => expect(parseNames('[[Inka und Markus Brand]]', 'person')).toEqual([]));

  it('splits people on "and", but keeps a company name whole', () => {
    expect(parseNames('[[Inka Brand]] und [[Markus Brand]]', 'person')).toEqual(['Inka Brand', 'Markus Brand']);
    expect(parseNames('[[Simon and Schuster]]', 'company')).toEqual(['Simon and Schuster']);
  });

  it.each([
    'diverse',
    'Various',
    'traditionell',
    'Unbekannt',
    'public domain',
    '{{flag|US}}',
    'Abacus – German',
    'Edition 2010',
    'Deutschland: Kosmos',
    '[[Datei:Logo.png]]',
  ])('%s: nobody', (value) => expect(parseNames(value, 'company')).toEqual([]));
});

describe('parseCompanies', () => {
  it('should keep the article a company name links to, when the name is that link alone', () => {
    expect(parseCompanies('[[Kosmos (Verlag)|Kosmos]], [[Hasbro]], Devir')).toEqual([
      { name: 'Kosmos', link: 'Kosmos (Verlag)' },
      { name: 'Hasbro', link: 'Hasbro' },
      { name: 'Devir', link: null },
    ]);
  });

  it('should drop the section a link points to', () => {
    expect(parseCompanies('[[Ravensburger#Spiele|Ravensburger]]')).toEqual([{ name: 'Ravensburger', link: 'Ravensburger' }]);
  });

  it('should give no link to a name written around a link', () => {
    expect(parseCompanies('[[Amigo Spiele|Amigo]] Verlag')).toEqual([{ name: 'Amigo Verlag', link: null }]);
  });
});

describe('toSourceGame', () => {
  const article = { pageId: 10136966, title: 'Azul (Spiel)', wiki: 'de' as const, item: 'Q44367843' };
  const aliases = {
    de: { mechanic: {}, category: {} },
    en: { mechanic: {}, category: {} },
    fr: { mechanic: { 'placement de tuiles': 'Tile Placement' }, category: { azulejos: 'Abstract Strategy' } },
  };

  it('reads a German infobox as a record linked to its Wikidata item', () => {
    const wikitext =
      '{{Infobox Spiel\n| Name=Azul\n| Autor=[[Michael Kiesling]]\n| Grafik=[[Philippe Guérin]], [[Chris Quilliams]]\n| Verlag=[[Plan B Games]]/[[Next Move]]\n| Erscheinungsjahr=2017\n| Mitspieler= 2–4\n| Dauer= 30–45 Minuten\n| Alter= ab 8 Jahren\n}}';
    expect(toSourceGame({ ...article, wikitext }, aliases)).toEqual({
      source: 'wikipedia-de',
      externalId: '10136966',
      name: 'Azul',
      titles: {},
      yearPublished: 2017,
      minPlayers: 2,
      maxPlayers: 4,
      minPlaytime: 30,
      maxPlaytime: 45,
      minAge: 8,
      imageUrl: null,
      thumbnailUrl: null,
      imageCredit: null,
      designers: [{ name: 'Michael Kiesling' }],
      artists: [{ name: 'Philippe Guérin' }, { name: 'Chris Quilliams' }],
      publishers: [{ name: 'Plan B Games' }, { name: 'Next Move' }],
      mechanics: [],
      categories: [],
      awards: [],
      rating: null,
      notability: null,
      crossIds: { wikidata: 'Q44367843' },
    });
  });

  it('reads numbered French parameters, and only the mechanics and themes it can name', () => {
    const wikitext =
      "{{Infobox Jeu\n| auteur1 = [[Bruno Faidutti]]\n| auteur2 = [[Serge Laget]]\n| joueurs mini = 2\n| joueurs maxi = 4\n| âge mini = 8\n| durée = 30 à 45 minutes\n| année = 2005\n| éditeur = Asmodée\n| mécanisme1 = ''draft'' secret<br/>placement de tuiles\n| thème1 = [[Azulejos]]\n}}";
    expect(toSourceGame({ ...article, wiki: 'fr', wikitext }, aliases)).toMatchObject({
      source: 'wikipedia-fr',
      designers: [{ name: 'Bruno Faidutti' }, { name: 'Serge Laget' }],
      publishers: [{ name: 'Asmodée' }],
      minPlayers: 2,
      maxPlayers: 4,
      minAge: 8,
      mechanics: [{ name: 'Tile Placement' }],
      categories: [{ name: 'Abstract Strategy' }],
    });
  });

  it('reads a French single player count: the template shows it alone', () => {
    expect(toSourceGame({ ...article, wiki: 'fr', wikitext: '{{Infobox Jeu|joueurs mini=2}}' }, aliases)).toMatchObject({ minPlayers: 2, maxPlayers: 2 });
  });

  it('should tie each publisher through the given resolver, once per publisher', () => {
    const wikitext = '{{Infobox Spiel\n| Verlag=[[Kosmos (Verlag)|Kosmos]]<br />[[Franckh-Kosmos]]<br />Devir\n}}';
    const publisher = ({ name, link }: { name: string; link: string | null }) =>
      link ? { name: 'Franckh-Kosmos', bggId: 37, wikidata: 'Q881194', ...(name === 'Franckh-Kosmos' ? {} : { writtenAs: name }) } : { name };
    expect(toSourceGame({ ...article, wikitext }, aliases, undefined, publisher).publishers).toEqual([
      { name: 'Franckh-Kosmos', bggId: 37, wikidata: 'Q881194', writtenAs: 'Kosmos' },
      { name: 'Devir' },
    ]);
  });

  it('keeps the image of an article without an infobox', () => {
    const credit = { from: 'commons' as const, author: null, license: 'CC0', licenseUrl: null, pageUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg' };
    const image = { imageUrl: 'https://upload.wikimedia.org/a.jpg', thumbnailUrl: null, credit };
    expect(toSourceGame({ ...article, wikitext: 'Text' }, aliases, image)).toMatchObject({
      imageUrl: image.imageUrl,
      imageCredit: credit,
      yearPublished: null,
      designers: [],
    });
  });
});

describe('showsGame', () => {
  const article = (title: string, wikitext: string) => ({ pageId: 1, title, wiki: 'de' as const, item: 'Q1', wikitext });

  it('trusts the image shown in the infobox, whatever its name', () => {
    expect(showsGame(article('Die Macher', '{{Infobox Spiel|Bild=Maulwurf_Company 02.jpg}}'), 'Maulwurf Company 02.jpg')).toBe(true);
    expect(showsGame(article('Die Macher', '{{Infobox Spiel|Bild=[[Datei:Maulwurf Company 02.jpg|250px]]}}'), 'Maulwurf Company 02.jpg')).toBe(true);
  });

  it('trusts another image only when its file is named after the game', () => {
    expect(showsGame(article('Container (Spiel)', 'Text'), 'Container the board game.webp')).toBe(true);
    expect(showsGame(article('Experiment (Spiel)', 'Text'), 'Tim De Rycke receiving the 2006 Games & Toys Award.jpg')).toBe(false);
    expect(showsGame(article('Go', 'Text'), 'Gorilla.jpg')).toBe(false);
  });
});
