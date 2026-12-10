import { describe, expect, it } from 'vitest';
import { filtersQuery, hasFilters, parseFilters } from '../src/lib/filters';

const parse = (query: string) => parseFilters(new URLSearchParams(query));

describe('parseFilters', () => {
  it('reads every criterion from the address', () => {
    expect(parse('q=azul&players=2&time=60&age=8&from=1995&to=2020')).toEqual({
      q: 'azul',
      players: 2,
      time: 60,
      age: 8,
      from: 1995,
      to: 2020,
    });
  });

  it('returns no criterion for a plain list address', () => {
    expect(parse('')).toEqual({});
    expect(parse('page=3')).toEqual({});
  });

  it('tidies the name and ignores a blank one', () => {
    expect(parse('q=%20%20les%20%20aventuriers%20')).toEqual({
      q: 'les aventuriers',
    });
    expect(parse('q=%20%20')).toEqual({});
  });

  it('cuts a long name to 100 characters', () => {
    expect(parse(`q=${'a'.repeat(300)}`).q).toHaveLength(100);
  });

  it('only keeps the values the boxes offer', () => {
    expect(parse('players=9&time=50&age=7')).toEqual({});
    expect(parse('players=8&time=180&age=18')).toEqual({
      players: 8,
      time: 180,
      age: 18,
    });
  });

  it('ignores values that are not whole numbers', () => {
    expect(parse('players=2.5&time=abc&age=&from=19x5')).toEqual({});
  });

  it('ignores years outside the plausible range', () => {
    expect(parse('from=-40&to=99999')).toEqual({});
  });

  it('swaps reversed years', () => {
    expect(parse('from=2020&to=1995')).toEqual({ from: 1995, to: 2020 });
  });

  it('keeps the first value when a criterion is repeated', () => {
    expect(parse('players=2&players=4')).toEqual({ players: 2 });
  });
});

describe('filtersQuery', () => {
  it('writes the criteria in a fixed order, with the page last', () => {
    expect(filtersQuery({ to: 2020, players: 2, q: 'les aventuriers' }, 2)).toBe('?q=les+aventuriers&players=2&to=2020&page=2');
  });

  it('leaves out the first page and an empty set of criteria', () => {
    expect(filtersQuery({}, 1)).toBe('');
    expect(filtersQuery({ age: 8 }, 1)).toBe('?age=8');
  });

  it('round-trips through parseFilters', () => {
    const filters = {
      q: 'Société',
      players: 4,
      time: 90,
      age: 10,
      from: 2000,
      to: 2010,
    };
    expect(parse(filtersQuery(filters).slice(1))).toEqual(filters);
  });
});

describe('hasFilters', () => {
  it('tells a filtered list from the plain one', () => {
    expect(hasFilters({})).toBe(false);
    expect(hasFilters({ players: 2 })).toBe(true);
  });
});
