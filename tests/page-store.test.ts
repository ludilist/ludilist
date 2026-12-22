import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it } from 'vitest';
import { dirStore, gzipPage, md5Hex, s3Store } from '../scripts/lib/page-store';

describe('md5Hex', () => {
  it('should give the MD5 of the bytes in hexadecimal, as R2 gives it for a single-part upload', () => {
    expect(md5Hex(Buffer.from('hello'))).toBe('5d41402abc4b2a76b9719d911017c592');
  });
});

describe('dirStore', () => {
  let dir: string;
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('should list what it stored with the MD5s, a page and the pages below its address included', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pages-'));
    const store = dirStore(dir);
    const catan = gzipPage(Buffer.from('<p>Catan</p>'));
    const second = gzipPage(Buffer.from('<p>2</p>'));
    const home = gzipPage(Buffer.from('<p>Accueil</p>'));

    await store.put('pages/fr', home, 'text/html');
    await store.put('pages/fr/jeux/catan', catan, 'text/html');
    await store.put('pages/fr/jeux?page=2', second, 'text/html');

    expect(await store.list()).toEqual(
      new Map([
        ['pages/fr', md5Hex(home)],
        ['pages/fr/jeux/catan', md5Hex(catan)],
        ['pages/fr/jeux?page=2', md5Hex(second)],
      ]),
    );
    expect(await readdir(join(dir, 'pages/fr'))).toContain('jeux%3Fpage=2.gz');
  });

  it('should forget what it removed', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pages-'));
    const store = dirStore(dir);
    await store.put('pages/fr/jeux/catan', gzipPage(Buffer.from('a')), 'text/html');
    await store.put('pages/fr/jeux/azul', gzipPage(Buffer.from('b')), 'text/html');

    await store.remove(['pages/fr/jeux/catan']);

    expect([...(await store.list()).keys()]).toEqual(['pages/fr/jeux/azul']);
  });

  it('should keep the commit apart from the pages', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pages-'));
    const store = dirStore(dir);

    expect(await store.readCommit()).toBeNull();
    await store.writeCommit('abc123');

    expect(await store.readCommit()).toBe('abc123');
    expect((await store.list()).size).toBe(0);
  });

  it('should keep a pending purge apart from the pages until it is cleared', async () => {
    dir = await mkdtemp(join(tmpdir(), 'pages-'));
    const store = dirStore(dir);

    expect(await store.purgePending()).toBe(false);
    await store.setPurgePending(true);
    expect(await store.purgePending()).toBe(true);
    expect((await store.list()).size).toBe(0);
    await store.setPurgePending(false);
    expect(await store.purgePending()).toBe(false);
  });
});

/** A bucket answering the S3 commands the store sends, and remembering them. */
function bucket(objects: Record<string, string>, pageSize = 2) {
  const sent: object[] = [];
  const client = {
    send: async (command: object) => {
      sent.push(command);
      if (command instanceof ListObjectsV2Command) {
        const { Prefix = '', ContinuationToken } = command.input;
        const keys = Object.keys(objects).filter((key) => key.startsWith(Prefix)).sort();
        const start = ContinuationToken ? Number(ContinuationToken) : 0;
        const next = start + pageSize;
        return {
          Contents: keys.slice(start, next).map((Key) => ({ Key, ETag: `"${objects[Key]}"` })),
          IsTruncated: next < keys.length,
          NextContinuationToken: next < keys.length ? String(next) : undefined,
        };
      }
      if (command instanceof GetObjectCommand) {
        const value = objects[command.input.Key!];
        if (value === undefined) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
        return { Body: { transformToString: async () => value } };
      }
      if (command instanceof DeleteObjectsCommand) return { Errors: [] };
      return {};
    },
  };
  return { client, sent };
}

const env = { endpoint: 'https://r2.example', bucket: 'pages', accessKeyId: 'id', secretAccessKey: 'secret' };

describe('s3Store', () => {
  it('should list every page across the bucket listing pages, with ETags unquoted', async () => {
    const { client, sent } = bucket({ 'pages/a': 'm1', 'pages/b': 'm2', 'pages/c': 'm3' });

    const listed = await s3Store(env, client).list();

    expect(listed).toEqual(new Map([['pages/a', 'm1'], ['pages/b', 'm2'], ['pages/c', 'm3']]));
    expect(sent.map((command) => (command as ListObjectsV2Command).input)).toMatchObject([
      { Bucket: 'pages', Prefix: 'pages/' },
      { Bucket: 'pages', Prefix: 'pages/', ContinuationToken: '2' },
    ]);
  });

  it('should store a page gzipped with its content type', async () => {
    const { client, sent } = bucket({});
    const body = gzipPage(Buffer.from('<p>Catan</p>'));

    await s3Store(env, client).put('pages/fr/jeux/catan', body, 'text/html; charset=utf-8');

    expect((sent[0] as PutObjectCommand).input).toEqual({
      Bucket: 'pages',
      Key: 'pages/fr/jeux/catan',
      Body: body,
      ContentType: 'text/html; charset=utf-8',
      ContentEncoding: 'gzip',
    });
  });

  it('should remove pages 1000 at a time', async () => {
    const { client, sent } = bucket({});
    const keys = Array.from({ length: 2500 }, (_, i) => `pages/${i}`);

    await s3Store(env, client).remove(keys);

    const batches = sent.map((command) => (command as DeleteObjectsCommand).input.Delete!.Objects!.map((o) => o.Key));
    expect(batches.map((batch) => batch.length)).toEqual([1000, 1000, 500]);
    expect(batches.flat()).toEqual(keys);
  });

  it('should read the commit, or nothing before the first one', async () => {
    expect(await s3Store(env, bucket({}).client).readCommit()).toBeNull();
    expect(await s3Store(env, bucket({ 'meta/commit': 'abc123' }).client).readCommit()).toBe('abc123');
  });

  it('should read a pending purge from its marker, and set or clear the marker', async () => {
    expect(await s3Store(env, bucket({}).client).purgePending()).toBe(false);
    expect(await s3Store(env, bucket({ 'meta/purge-pending': '' }).client).purgePending()).toBe(true);

    const { client, sent } = bucket({});
    await s3Store(env, client).setPurgePending(true);
    await s3Store(env, client).setPurgePending(false);

    expect(sent[0]).toBeInstanceOf(PutObjectCommand);
    expect(sent[1]).toBeInstanceOf(DeleteObjectCommand);
    expect(sent.map((command) => (command as PutObjectCommand | DeleteObjectCommand).input.Key)).toEqual(['meta/purge-pending', 'meta/purge-pending']);
  });
});
