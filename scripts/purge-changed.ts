/**
 * Purges from the page cache only the pages a data load changed, instead of the whole site:
 *   pnpm purge:changed snapshot <file>   before the load, notes the games on the site and the publishers' facts
 *   pnpm purge:changed purge <file>      after it, purges the pages showing a game changed, added or deleted since,
 *                                        and those of the publishers whose facts changed
 * Reads DATABASE_URL, and for the purge PURGE_TOKEN and SITE_URL (default https://ludilist.com). Changes that belong
 * to no game (term translations, a catalogue's name) need a purge of the whole site: `POST /api/purge` without a body.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { changedTags, takeSnapshot, type Snapshot } from './lib/changed-pages';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { purgeTags } from './lib/purge';

const [command, file] = process.argv.slice(2);
if (!file || (command !== 'snapshot' && command !== 'purge')) throw new Error('Usage: pnpm purge:changed <snapshot|purge> <file>');

const { db, close } = openDb();
try {
  if (command === 'snapshot') {
    writeFileSync(file, JSON.stringify(await takeSnapshot(db)));
  } else {
    const token = process.env.PURGE_TOKEN;
    if (!token) throw new Error('PURGE_TOKEN is missing.');
    const tags = await changedTags(db, JSON.parse(readFileSync(file, 'utf8')) as Snapshot);
    await purgeTags(tags, { siteUrl: process.env.SITE_URL ?? 'https://ludilist.com', token });
    log.info({ tags: tags.length }, 'Changed pages purged');
  }
} finally {
  await close();
}
