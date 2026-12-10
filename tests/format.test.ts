import { describe, expect, it } from 'vitest';
import { summaryParagraphs } from '../src/lib/format';

describe('summaryParagraphs', () => {
  it('should split a summary into its paragraphs, on blank lines', () => {
    expect(summaryParagraphs('Bohnanza is a card game.\n\nEach player plants beans.\n \nA classic.')).toEqual([
      'Bohnanza is a card game.',
      'Each player plants beans.',
      'A classic.',
    ]);
  });

  it('should keep a summary written as one paragraph whole', () => {
    expect(summaryParagraphs('You build an empire.\nA demanding game.')).toEqual(['You build an empire.\nA demanding game.']);
  });
});
