import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { gzipSync } from 'fflate';
import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { STORED_PAGE_PREFIX } from '../../src/lib/stored-pages';

const COMMIT_KEY = 'meta/commit';
const PURGE_PENDING_KEY = 'meta/purge-pending';
const MAX_DELETE_KEYS = 1000;

/**
 * The stored form of a page: the same bytes for the same page on every machine, so its MD5 changes only with it.
 * A JavaScript deflate, because Node's zlib writes the system in the header and may compress differently by CPU;
 * fflate writes no time with `mtime: 0` and always marks the system as unix.
 */
export const gzipPage = (body: Uint8Array): Buffer => Buffer.from(gzipSync(body, { level: 9, mtime: 0 }));

export const md5Hex = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

/** Where pages rendered ahead of time are kept: an R2 bucket in production, a folder to look at them locally. */
export interface PageStore {
  /** Every stored page, key → MD5 hex of its gzipped body; keys under `pages/` only. */
  list(): Promise<Map<string, string>>;
  /** Stores a gzipped page, served with this `Content-Type` and `Content-Encoding: gzip`. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** The commit the stored pages were rendered from, null before the first run. */
  readCommit(): Promise<string | null>;
  writeCommit(sha: string): Promise<void>;
  /** Whether pages were written or removed since the cache was last purged: set before the first write, cleared after the purge. */
  purgePending(): Promise<boolean>;
  setPurgePending(pending: boolean): Promise<void>;
}

export type S3Env = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
type S3Like = Pick<S3Client, 'send'>;

/** An R2 bucket through its S3 API. For a single-part upload, R2's ETag is the MD5 of the body. */
export function s3Store(
  { endpoint, bucket, accessKeyId, secretAccessKey }: S3Env,
  client: S3Like = new S3Client({ endpoint, region: 'auto', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } }),
): PageStore {
  const read = async (key: string) => {
    try {
      const answer = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return (await answer.Body!.transformToString()).trim();
    } catch (error) {
      if ((error as Error).name === 'NoSuchKey') return null;
      throw error;
    }
  };
  return {
    async list() {
      const stored = new Map<string, string>();
      let token: string | undefined;
      do {
        const answer = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: STORED_PAGE_PREFIX, ContinuationToken: token }));
        for (const { Key, ETag } of answer.Contents ?? []) stored.set(Key!, ETag!.replaceAll('"', ''));
        token = answer.IsTruncated ? answer.NextContinuationToken : undefined;
      } while (token);
      return stored;
    },
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ContentEncoding: 'gzip' }));
    },
    async remove(keys) {
      for (let start = 0; start < keys.length; start += MAX_DELETE_KEYS) {
        const batch = keys.slice(start, start + MAX_DELETE_KEYS);
        const answer = await client.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
        );
        if (answer.Errors?.length) throw new Error(`Bucket refused to remove ${answer.Errors.length} of ${batch.length} pages`);
      }
    },
    readCommit: () => read(COMMIT_KEY),
    async writeCommit(sha) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: COMMIT_KEY, Body: sha, ContentType: 'text/plain' }));
    },
    purgePending: async () => (await read(PURGE_PENDING_KEY)) !== null,
    async setPurgePending(pending) {
      await client.send(
        pending
          ? new PutObjectCommand({ Bucket: bucket, Key: PURGE_PENDING_KEY, Body: '', ContentType: 'text/plain' })
          : new DeleteObjectCommand({ Bucket: bucket, Key: PURGE_PENDING_KEY }),
      );
    },
  };
}

/*
 * A key becomes a file named after it plus `.gz`: a page's address can be both a page and the start of others
 * (`pages/fr` and `pages/fr/jeux`), which a file and a folder of the same name cannot be. `%` is escaped before `?`
 * so a file name always reads back as its key. The content type is not kept: it is only needed when serving.
 */
const fileName = (key: string) => `${key.replaceAll('%', '%25').replaceAll('?', '%3F')}.gz`;
const keyOf = (file: string) => file.slice(0, -'.gz'.length).replaceAll('%3F', '?').replaceAll('%25', '%');

/** A local folder holding the pages as gzipped files. */
export function dirStore(dir: string): PageStore {
  const pathOf = (key: string) => join(dir, fileName(key));
  const commitPath = join(dir, COMMIT_KEY);
  const purgePendingPath = join(dir, PURGE_PENDING_KEY);
  return {
    async list() {
      const pagesDir = join(dir, STORED_PAGE_PREFIX);
      const entries = await readdir(pagesDir, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const stored = new Map<string, string>();
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        stored.set(keyOf(relative(dir, path).split(sep).join('/')), md5Hex(await readFile(path)));
      }
      return stored;
    },
    async put(key, body) {
      await mkdir(dirname(pathOf(key)), { recursive: true });
      await writeFile(pathOf(key), body);
    },
    async remove(keys) {
      for (const key of keys) await rm(pathOf(key), { force: true });
    },
    async readCommit() {
      return readFile(commitPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
    },
    async writeCommit(sha) {
      await mkdir(dirname(commitPath), { recursive: true });
      await writeFile(commitPath, sha);
    },
    purgePending: () => access(purgePendingPath).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    ),
    async setPurgePending(pending) {
      if (!pending) return rm(purgePendingPath, { force: true });
      await mkdir(dirname(purgePendingPath), { recursive: true });
      await writeFile(purgePendingPath, '');
    },
  };
}
