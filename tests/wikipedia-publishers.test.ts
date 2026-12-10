import { describe, expect, it } from 'vitest';
import type { PublisherItem } from '../src/lib/wikidata/parse';
import { namesMatch, publisherRef } from '../src/lib/wikipedia/publishers';

const item = (id: string, name: string, names: string[] = [name], kinds = ['Q4830453'], bggId: number | null = null): PublisherItem => ({
  id,
  name,
  bggId,
  names,
  kinds,
});
const kosmos = item('Q881194', 'Franckh-Kosmos', ['Franckh-Kosmos', 'Kosmos Verlag'], undefined, 37);
const schmidt = item('Q882160', 'Schmidt Spiele');
const ravensburger = item('Q697136', 'Ravensburger', ['Ravensburger', 'Ravensburger AG']);
const hasbro = item('Q501476', 'Hasbro');
const parkerBrothers = item('Q1814447', 'Parker Brothers');

describe('namesMatch', () => {
  it('should match spellings that differ only by case, accents, punctuation or legal form', () => {
    expect(namesMatch('Asmodée Éditions', ['Asmodee'])).toBe(true);
    expect(namesMatch('Ravensburger Spieleverlag GmbH', ['Ravensburger'])).toBe(true);
    expect(namesMatch('IELLO', ['Iello'])).toBe(true);
  });

  it('should match a name contained word for word in the other', () => {
    expect(namesMatch('Kosmos', ['Franckh-Kosmos'])).toBe(true);
    expect(namesMatch('Rio Grande', ['Rio Grande Games'])).toBe(true);
  });

  it('should not match another brand, nor a word cut in the middle', () => {
    expect(namesMatch('Blatz Spiele', ['Schmidt Spiele'])).toBe(false);
    expect(namesMatch('alea', ['Ravensburger'])).toBe(false);
    expect(namesMatch('Parker', ['Hasbro'])).toBe(false);
    expect(namesMatch('Kos', ['Kosmos'])).toBe(false);
  });

  it('should not match a longer name, which may be another company holding that name', () => {
    expect(namesMatch('Eagle-Gryphon Games', ['Eagle Games'])).toBe(false);
    expect(namesMatch('Alea/Ravensburger', ['Ravensburger'])).toBe(false);
  });

  it('should not match a name made only of generic words', () => {
    expect(namesMatch('Spiele', ['Schmidt Spiele'])).toBe(false);
  });
});

describe('publisherRef', () => {
  it('should tie a linked name to its item, under the item name, keeping how the infobox wrote it', () => {
    expect(publisherRef({ name: 'Kosmos', link: 'Kosmos (Verlag)' }, kosmos, [])).toEqual({
      name: 'Franckh-Kosmos',
      bggId: 37,
      wikidata: 'Q881194',
      writtenAs: 'Kosmos',
    });
  });

  it('should leave out writtenAs when the infobox uses the item name', () => {
    expect(publisherRef({ name: 'Hasbro', link: 'Hasbro' }, hasbro, [])).toEqual({ name: 'Hasbro', bggId: null, wikidata: 'Q501476' });
  });

  it('should keep a brand apart from the parent company its link leads to', () => {
    expect(publisherRef({ name: 'Blatz Spiele', link: 'Schmidt Spiele' }, schmidt, [schmidt])).toEqual({ name: 'Blatz Spiele' });
    expect(publisherRef({ name: 'alea', link: 'Ravensburger' }, ravensburger, [])).toEqual({ name: 'alea' });
  });

  it('should not tie a name to a person, a game or a place its link leads to', () => {
    const person = item('Q42', 'Klaus Teuber', ['Klaus Teuber'], ['Q5']);
    expect(publisherRef({ name: 'Klaus Teuber', link: 'Klaus Teuber' }, person, [])).toEqual({ name: 'Klaus Teuber' });
  });

  it('should tie an unlinked name to the one publisher of the game on Wikidata it matches', () => {
    expect(publisherRef({ name: 'Parker', link: null }, undefined, [hasbro, parkerBrothers])).toEqual({
      name: 'Parker Brothers',
      bggId: null,
      wikidata: 'Q1814447',
      writtenAs: 'Parker',
    });
  });

  it('should keep an unlinked name by itself when no publisher of the game, or several, match it', () => {
    expect(publisherRef({ name: 'Devir', link: null }, undefined, [hasbro])).toEqual({ name: 'Devir' });
    const other = item('Q2', 'Parker Games');
    expect(publisherRef({ name: 'Parker', link: null }, undefined, [parkerBrothers, other])).toEqual({ name: 'Parker' });
  });

  it('should fall back on the game publishers when the link leads to no matching item', () => {
    expect(publisherRef({ name: 'Parker', link: 'Hasbro' }, hasbro, [parkerBrothers])).toMatchObject({ wikidata: 'Q1814447' });
  });
});
