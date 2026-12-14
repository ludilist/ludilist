import { describe, expect, it } from 'vitest';
import { formatDate, formatRank, paths, preferredLocale, sectionFromSegment, t } from '../src/i18n';
import { slugify } from '../src/lib/format';
import { sortContentForLocale } from '../src/lib/games';

describe('i18n', () => {
  it('builds localized paths', () => {
    expect(paths.game('fr', 'azul')).toBe('/fr/jeux/azul');
    expect(paths.game('en', 'azul')).toBe('/en/games/azul');
    expect(paths.games('fr', 2)).toBe('/fr/jeux?page=2');
    expect(paths.games('en', 1, { q: 'azul', players: 2 })).toBe('/en/games?q=azul&players=2');
    expect(paths.designer('fr', 'antoine-bauza')).toBe('/fr/auteurs/antoine-bauza');
    expect(paths.publisher('en', 'days-of-wonder', 2)).toBe('/en/publishers/days-of-wonder?page=2');
    expect(sectionFromSegment('fr', 'jeux')).toBe('games');
    expect(sectionFromSegment('fr', 'editeurs')).toBe('publishers');
    expect(sectionFromSegment('en', 'jeux')).toBeUndefined();
  });

  it('picks the visitor language from Accept-Language', () => {
    expect(preferredLocale('en-US,en;q=0.9,fr;q=0.8')).toBe('en');
    expect(preferredLocale('de-DE,de;q=0.9,fr;q=0.5')).toBe('fr');
    expect(preferredLocale('de-DE')).toBe('fr');
    expect(preferredLocale(null)).toBe('fr');
  });

  it('should write the first day of the month as an ordinal in French', () => {
    expect(formatDate('fr', new Date('2026-12-01'))).toBe('1er décembre 2026');
    expect(formatDate('fr', new Date('2026-12-02'))).toBe('2 décembre 2026');
    expect(formatDate('en', new Date('2026-12-01'))).toBe('December 1, 2026');
  });

  it('should write a rank as an ordinal in French, 1ᵉʳ then 2ᵉ', () => {
    expect(formatRank('fr', 1)).toBe('1ᵉʳ');
    expect(formatRank('fr', 2)).toBe('2ᵉ');
    expect(formatRank('fr', 1234)).toBe('1\u202f234ᵉ');
    expect(formatRank('en', 1234)).toBe('1,234');
  });

  it('fills message variables', () => {
    expect(t('fr', 'game.playersValue', { min: 2, max: 4 })).toBe('2 à 4');
  });

  it('slugifies names', () => {
    expect(slugify('Les Aventuriers du Rail')).toBe('les-aventuriers-du-rail');
    expect(slugify('Dune: Imperium')).toBe('dune-imperium');
    expect(slugify('Brass: Birmingham')).toBe('brass-birmingham');
    expect(slugify('Kingdomino’s Été')).toBe('kingdominos-ete');
  });
});

describe('sortContentForLocale', () => {
  const link = (locale: string, kind: 'review' | 'video', day: number) => ({ locale, kind, publishedAt: new Date(2026, 0, day) });

  it('puts the reader language first, then English, then others', () => {
    const sorted = sortContentForLocale([link('de', 'review', 1), link('en', 'video', 1), link('fr', 'video', 1), link('fr', 'review', 2)], 'fr');
    expect(sorted.map((l) => `${l.locale}-${l.kind}`)).toEqual(['fr-review', 'fr-video', 'en-video', 'de-review']);
  });
});
