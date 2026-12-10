import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { plainText, toCommonsImage, toCoverImage, type FilePage, type WikimediaImage } from '../src/lib/wikimedia-images';

// Real Commons answers for two files and a missing one, trimmed to the properties Ludilist asks for.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/commons-imageinfo.json', import.meta.url), 'utf8')) as Record<
  'page' | 'thumbnail',
  { query: { pages: FilePage[] } }
>;
const file = (call: 'page' | 'thumbnail', title: string) => fixture[call].query.pages.find((p) => p.title === title);
/** The Commons credit of an image, for the checks on its author and license. */
const commonsCredit = (image: WikimediaImage | null) => (image?.credit.from === 'commons' ? image.credit : undefined);
const catan = 'File:Nepomuk 280 - Osadníci z Katanu.jpg';
const withMeta = (extmetadata: NonNullable<FilePage['imageinfo']>[number]['extmetadata']): FilePage => {
  const page = file('page', catan)!;
  return { ...page, imageinfo: [{ ...page.imageinfo![0], extmetadata }] };
};

describe('toCommonsImage', () => {
  it('gives both thumbnails and the credit of a file, the author as text', () => {
    expect(toCommonsImage(file('page', catan), file('thumbnail', catan))).toEqual({
      imageUrl: expect.stringMatching(/^https:\/\/thumb\.wikimedia\.org\/.+\/500px-Nepomuk/),
      thumbnailUrl: expect.stringMatching(/^https:\/\/thumb\.wikimedia\.org\/.+\/120px-Nepomuk/),
      credit: {
        from: 'commons',
        author: 'Matěj Baťha',
        license: 'CC BY-SA 3.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0',
        pageUrl: 'https://commons.wikimedia.org/wiki/File:Nepomuk_280_-_Osadn%C3%ADci_z_Katanu.jpg',
      },
    });
  });

  it('leaves out a missing file', () => {
    expect(toCommonsImage(file('page', 'File:Does not exist zzz.jpg'), undefined)).toBeNull();
  });

  it('leaves out a file whose license is not stated, since it could not be credited', () => {
    expect(toCommonsImage(withMeta({ Artist: { value: 'Someone' } }), undefined)).toBeNull();
  });

  it('keeps a file without a named author, crediting its license only', () => {
    expect(toCommonsImage(withMeta({ LicenseShortName: { value: 'Public domain' } }), undefined)?.credit).toMatchObject({
      author: null,
      license: 'Public domain',
      licenseUrl: null,
    });
  });

  it('names nobody rather than a Commons placeholder, and keeps the name of an assumed author', () => {
    const author = (value: string) => commonsCredit(toCommonsImage(withMeta({ Artist: { value }, LicenseShortName: { value: 'CC0' } }), undefined))?.author;
    expect(author('Unknown author<span style="display: none;">Unknown author</span>')).toBeNull();
    expect(author('No machine-readable author provided. Peng assumed (based on copyright claims).')).toBe('Peng');
  });

  it.each([
    ['The original uploader was FH at French Wikipedia.', 'FH'],
    ['Original uploader was Autodafe at lt.wikipedia', 'Autodafe'],
    ['Peng (talk) 10:39, 28 October 2009 (UTC)', 'Peng'],
    ['Own work by Liko81 (talk), transferred to Commons by RicHard-59', 'Liko81'],
    ['fir0002 flagstaffotos [at] gmail.com Canon 20D + Canon 70-200mm f/2.8 L', 'fir0002'],
    ['Dave Bernazzani http://www.geocities.com/dbergis/freeware.htm', 'Dave Bernazzani'],
    ['Roland Scheicher at German Wikipedia (Original text: de:Benutzer:Roland Scheicher)', 'Roland Scheicher'],
    ['Roland Scheicher / Roland Scheicher at German Wikipedia', 'Roland Scheicher'],
    ['User François Haffner on fr.wikipedia', 'François Haffner'],
    ['Geoff Peters from Vancouver, BC, Canada', 'Geoff Peters'],
    ['David Martín :: Suki_ :: from Balearic Island, Spain', 'David Martín :: Suki_'],
    ['Img_3348.jpg_(3741349219).jpg: Clarence Risher derivative work: Gnomus (talk)', 'Clarence Risher derivative work: Gnomus'],
  ])('keeps the name only from "%s"', (value, expected) => {
    expect(commonsCredit(toCommonsImage(withMeta({ Artist: { value }, LicenseShortName: { value: 'CC BY-SA 3.0' } }), undefined))?.author).toBe(expected);
  });

  it('cuts a long free-form credit at a whole word', () => {
    const value = 'Photograph: Morphy Auctions (Denver, Pennsylvania, USA) Box: McLoughlin Brothers';
    const author = commonsCredit(toCommonsImage(withMeta({ Artist: { value }, LicenseShortName: { value: 'CC0' } }), undefined))?.author;
    expect(author).toBe('Photograph: Morphy Auctions (Denver, Pennsylvania, USA)…');
  });

  it('accepts only https addresses, and images only from Wikimedia', () => {
    const page = file('page', catan)!;
    const info = page.imageinfo![0]!;
    const elsewhere = { ...page, imageinfo: [{ ...info, thumburl: 'https://example.com/a.jpg' }] };
    expect(toCommonsImage(elsewhere, undefined)).toBeNull();
    const license = toCommonsImage(withMeta({ ...info.extmetadata, LicenseUrl: { value: 'javascript:alert(1)' } }), undefined);
    expect(commonsCredit(license)?.licenseUrl).toBeNull();
  });
});

describe('toCoverImage', () => {
  const page = (descriptionurl: string): FilePage => ({
    title: 'File:Box.jpg',
    imageinfo: [{ thumburl: 'https://upload.wikimedia.org/wikipedia/en/a/a3/Box.jpg', descriptionurl }],
  });

  it('credits a box to its rights holders through its Wikipedia file page', () => {
    expect(toCoverImage(page('https://en.wikipedia.org/wiki/File:Box.jpg'), undefined)).toEqual({
      imageUrl: 'https://upload.wikimedia.org/wikipedia/en/a/a3/Box.jpg',
      thumbnailUrl: null,
      credit: { from: 'wikipedia', pageUrl: 'https://en.wikipedia.org/wiki/File:Box.jpg' },
    });
  });

  it('leaves out a box whose file page is not on Wikipedia', () => {
    expect(toCoverImage(page('https://example.com/File:Box.jpg'), undefined)).toBeNull();
  });
});

describe('plainText', () => {
  it('drops tags and decodes entities', () => {
    expect(plainText('<a href="//x">Jean &amp; Zoé</a><br/>&#233;&#x2014;&nbsp;fin')).toBe('Jean & Zoé é— fin');
  });

  it('drops the hidden copies Commons adds', () => {
    expect(plainText('Ann<span style="display: none;">Ann</span>')).toBe('Ann');
  });
});
