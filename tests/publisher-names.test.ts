import { describe, expect, it } from 'vitest';
import { checkRenames, suggestRenames, type PublisherRename } from '../scripts/lib/publisher-names';

const rename = (overrides: Partial<PublisherRename> = {}): PublisherRename => ({
  slug: 'new-name',
  name: 'New Name',
  formerly: ['Old Name'],
  wikidata: 'Q991000001',
  source: 'https://example.org/renamed',
  ...overrides,
});

describe('checkRenames', () => {
  it('should accept a complete entry, also when its page keeps the address of its former name', () => {
    expect(() => checkRenames([rename(), rename({ slug: 'before', name: 'After', formerly: ['Before'], wikidata: undefined })])).not.toThrow();
  });

  it.each([
    ['an address that is not one', { slug: 'New Name' }],
    ['no former name', { formerly: [] }],
    ['an empty name', { name: ' ' }],
    ['a current name listed as a former one', { formerly: ['New Name'] }],
    ['a wrong Wikidata item', { wikidata: '105' }],
    ['no source', { source: '' }],
  ])('should refuse %s', (_, overrides) => {
    expect(() => checkRenames([rename(overrides)])).toThrow('Publisher rename');
  });

  it('should refuse two entries claiming the same name or the same Wikidata item', () => {
    const other = { slug: 'other', name: 'Other', formerly: ['Elsewhere'], wikidata: 'Q991000002' };
    expect(() => checkRenames([rename(), rename({ ...other, formerly: ['Old Name'] })])).toThrow('old-name');
    expect(() => checkRenames([rename(), rename({ ...other, wikidata: 'Q991000001' })])).toThrow('Q991000001');
  });
});

describe('suggestRenames', () => {
  const item = { id: 'Q991000001', name: 'New Name Games', bggId: null, names: ['New Name Games', 'New Name', 'Old Name'], kinds: [] };
  const page = (slug: string, games: number, wikidataId: string | null = null) => ({ slug, name: slug, wikidataId, games });

  it('should suggest the pages matching the names of one Wikidata publisher, the largest first', () => {
    const [suggestion] = suggestRenames([item], [page('old-name', 2), page('new-name', 9), page('unrelated', 5)]);
    expect(suggestion!.pages.map((p) => p.slug)).toEqual(['new-name', 'old-name']);
  });

  it('should not match pages by names without Latin letters, whose slug is empty', () => {
    const named = { ...item, names: [...item.names, '株式会社'] };
    expect(suggestRenames([named], [page('new-name', 9), page('', 2)])).toEqual([]);
  });

  it('should suggest nothing for a single page, nor for a page tied to another item', () => {
    expect(suggestRenames([item], [page('new-name', 9)])).toEqual([]);
    expect(suggestRenames([item], [page('new-name', 9), page('old-name', 2, 'Q991000002')])).toEqual([]);
  });
});
