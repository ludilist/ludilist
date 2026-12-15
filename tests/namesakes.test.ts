import { describe, expect, it } from 'vitest';
import { Namesakes } from '../scripts/lib/namesakes';

const known = { name: 'Ticket to Ride', titles: ['Les Aventuriers du Rail', null], yearPublished: 2004, wikidataIds: ['Q228308'] };
const candidate = { externalId: 'Q1', name: 'Ticket To Ride', titles: {}, yearPublished: 2004 };

describe('Namesakes', () => {
  it('recognizes a game by its name, whatever the case and accents', () => expect(new Namesakes([known]).has(candidate)).toBe(true));

  it('recognizes a game by a title in another language', () =>
    expect(new Namesakes([known]).has({ ...candidate, name: 'Zug um Zug', titles: { fr: 'Les aventuriers du rail' } })).toBe(true));

  it('takes an unknown year for a possible match', () => expect(new Namesakes([known]).has({ ...candidate, yearPublished: null })).toBe(true));

  it('tells apart two games of the same name published in different years', () =>
    expect(new Namesakes([known]).has({ ...candidate, yearPublished: 1990 })).toBe(false));

  it('does not take a game for its own namesake when it is imported again', () =>
    expect(new Namesakes([known]).has({ ...candidate, externalId: 'Q228308' })).toBe(false));

  it('remembers the games added during an import', () => {
    const namesakes = new Namesakes([]);
    namesakes.add(candidate);
    expect(namesakes.has({ ...candidate, externalId: 'Q2' })).toBe(true);
  });
});
