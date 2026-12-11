import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { privateDataPath } from '../scripts/lib/private-data';
import type { LudilistGame } from '../scripts/lib/seed';
import { summaryParagraphs } from '../src/lib/format';
import type { GenreTerms } from '../src/lib/wikidata/parse';
import type { TermAliases } from '../src/lib/wikipedia/parse';

// The private data (see scripts/lib/private-data.ts) is checked where it is present: not in a clone of this repository alone.
const gamesFile = privateDataPath('ludilist-games.json');
const games = existsSync(gamesFile) ? (JSON.parse(readFileSync(gamesFile, 'utf8')) as LudilistGame[]) : [];

const FACTS = ['year', 'players', 'playtime', 'age', 'designers', 'publishers'] as const;
const ALLOWED = new Set(['bggId', 'wikidata', 'catalogue', 'name', 'frTitle', ...FACTS, 'checkedAgainst', 'summary']);

// Ludilist publishes these facts under its own license: they must be checked against sources other than BGG.
describe.skipIf(!existsSync(gamesFile))('ludilist-games.json (private data)', () => {
  it.each(games.map((g) => [g.name, g] as const))('%s holds only Ludilist fields, never BGG figures', (_, game) => {
    expect(Object.keys(game).filter((k) => !ALLOWED.has(k))).toEqual([]);
  });

  it.each(games.map((g) => [g.name, g] as const))('%s cites where its facts were checked, outside BGG', (_, game) => {
    if (FACTS.some((f) => game[f] !== undefined)) expect(game.checkedAgainst?.length).toBeGreaterThan(0);
    for (const url of game.checkedAgainst ?? []) {
      expect(new URL(url).hostname).not.toMatch(/(^|\.)boardgamegeek\.com$/);
    }
  });

  it.each(games.map((g) => [g.name, g] as const))('%s brings a summary in French and English, or at least one fact', (_, game) => {
    if (game.summary) {
      expect(game.summary.fr.trim()).not.toBe('');
      expect(game.summary.en.trim()).not.toBe('');
    } else {
      expect(FACTS.some((f) => game[f] !== undefined)).toBe(true);
    }
  });

  // The first paragraph is the page's description in search results, which cut it beyond about 160 characters.
  const summarized = games.filter((g) => g.summary);
  it.each(summarized.map((g) => [g.name, g] as const))('%s has a summary in three paragraphs that opens with a short presentation', (_, game) => {
    for (const text of [game.summary!.fr, game.summary!.en]) {
      const paragraphs = summaryParagraphs(text);
      expect(paragraphs).toHaveLength(3);
      expect(paragraphs[0]!.length).toBeLessThanOrEqual(170);
    }
  });

  it('lists each game once, named by exactly one of its BGG id, its Wikidata item or the key of the catalogue that created it', () => {
    const ids = games.map((g) => g.bggId ?? g.wikidata ?? `${g.catalogue?.slug}:${g.catalogue?.key}`);
    expect(ids.length).toBe(new Set(ids).size);
    expect(games.filter((g) => [g.bggId, g.wikidata, g.catalogue].filter((id) => id !== undefined).length !== 1).map((g) => g.name)).toEqual([]);
    expect(games.filter((g) => g.wikidata !== undefined && !/^Q\d+$/.test(g.wikidata)).map((g) => g.name)).toEqual([]);
  });

  it.each(games.map((g) => [g.name, g] as const))('%s holds plausible facts', (_, game) => {
    if (game.year !== undefined) expect(game.year).toBeGreaterThan(1800);
    for (const [min, max] of [game.players, game.playtime].filter((r) => r !== undefined)) {
      expect(min).toBeGreaterThan(0);
      expect(max).toBeGreaterThanOrEqual(min);
    }
    if (game.age !== undefined) expect(game.age).toBeLessThanOrEqual(21);
  });
});

describe('data/image-removals.json', () => {
  const removals = JSON.parse(readFileSync(new URL('../data/image-removals.json', import.meta.url), 'utf8')) as { wikidata: string; requested: string }[];

  it('names each game by its Wikidata id, with the date its rights holder asked', () => {
    for (const r of removals) {
      expect(r.wikidata).toMatch(/^Q\d+$/);
      expect(r.requested).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe('data/term-aliases.json', () => {
  const terms = JSON.parse(readFileSync(new URL('../data/terms.json', import.meta.url), 'utf8')) as Record<'mechanic' | 'category', Record<string, string>>;
  const aliases = JSON.parse(readFileSync(new URL('../data/term-aliases.json', import.meta.url), 'utf8')) as TermAliases;

  it.each(Object.keys(aliases) as (keyof TermAliases)[])('maps lowercase %s wording to translated terms only', (wiki) => {
    for (const kind of ['mechanic', 'category'] as const) {
      for (const [label, term] of Object.entries(aliases[wiki][kind])) {
        expect(label).toBe(label.trim().toLowerCase());
        expect(Object.keys(terms[kind])).toContain(term);
      }
    }
  });
});

describe('data/wikidata-genres.json', () => {
  const terms = JSON.parse(readFileSync(new URL('../data/terms.json', import.meta.url), 'utf8')) as GenreTerms;
  const genres = JSON.parse(readFileSync(new URL('../data/wikidata-genres.json', import.meta.url), 'utf8')) as GenreTerms;

  it.each(['mechanic', 'category'] as const)('maps Wikidata items to translated terms only (%s)', (kind) => {
    for (const [item, term] of Object.entries(genres[kind])) {
      expect(item).toMatch(/^Q\d+$/);
      expect(Object.keys(terms[kind])).toContain(term);
    }
  });
});
