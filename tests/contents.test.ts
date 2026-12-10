import { describe, expect, it } from 'vitest';
import { contentsItem } from '../src/lib/contents';

describe('contentsItem', () => {
  it('should leave French items as the publisher lists them', () => {
    expect(contentsItem('66 cartes', 'fr')).toBe('66 cartes');
  });

  it('should translate a known component with its quantity', () => {
    expect(contentsItem('66 cartes', 'en')).toBe('66 cards');
    expect(contentsItem('1 bloc de scores', 'en')).toBe('1 score pad');
    expect(contentsItem('règle du jeu', 'en')).toBe('rules');
    expect(contentsItem('4 plateaux individuels', 'en')).toBe('4 player boards');
  });

  it('should put French modifiers before the noun, and keep a size', () => {
    expect(contentsItem('12 pions en bois', 'en')).toBe('12 wooden pawns');
    expect(contentsItem('1 sac en tissu', 'en')).toBe('1 cloth bag');
    expect(contentsItem('5 tuiles recto-verso en bois', 'en')).toBe('5 double-sided wooden tiles');
    expect(contentsItem('55 cartes (56x87mm)', 'en')).toBe('55 cards (56x87mm)');
    expect(contentsItem('90 cartes 80x100mm', 'en')).toBe('90 cards 80x100mm');
    expect(contentsItem('la règle du jeu', 'en')).toBe('rules');
    expect(contentsItem('16 pièces en hêtre', 'en')).toBe('16 beech pieces');
  });

  it('should name a common kind of card or token before its noun, but keep the names of the game', () => {
    expect(contentsItem('13 cartes Objectif', 'en')).toBe('13 Objective cards');
    expect(contentsItem('150 cartes Personnage recto-verso', 'en')).toBe('150 double-sided Character cards');
    expect(contentsItem('9 tuiles Cité', 'en')).toBe('9 tuiles Cité');
  });

  it('should keep an item in French, whole, when it has any unknown word', () => {
    expect(contentsItem('12 jetons Pélicans', 'en')).toBe('12 jetons Pélicans');
    expect(contentsItem('40 pions Maisons en bois (10 de 4 couleurs)', 'en')).toBe('40 pions Maisons en bois (10 de 4 couleurs)');
    expect(contentsItem('1 ruban de mesure', 'en')).toBe('1 ruban de mesure');
  });

  it('should only drop a whole French article, not the start of a word', () => {
    expect(contentsItem('1 lampe', 'en')).toBe('1 lamp');
    expect(contentsItem("l'aide de jeu", 'en')).toBe('player aid');
  });
});
