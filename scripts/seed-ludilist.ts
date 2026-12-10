/**
 * Loads the Ludilist games (`ludilist-games.json` in the private data, see `lib/private-data.ts`) and the term
 * translations (data/terms.json); without the private data, only the term translations.
 * They are the lowest-priority source (`ludilist`): Wikidata values always win over them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { privateDataPath } from './lib/private-data';
import { seedLudilist, type LudilistGame, type TermNames } from './lib/seed';

const gamesFile = privateDataPath('ludilist-games.json');
if (!existsSync(gamesFile)) log.warn({ file: gamesFile }, 'No private data: Ludilist games skipped');
const ludilistGames = existsSync(gamesFile) ? (JSON.parse(readFileSync(gamesFile, 'utf8')) as LudilistGame[]) : [];
const termNames = JSON.parse(readFileSync('data/terms.json', 'utf8')) as TermNames;

const { db, close } = openDb();
try {
  const result = await seedLudilist(db, ludilistGames, termNames);
  log.info({ games: ludilistGames.length, ...result }, 'Ludilist games loaded');
} finally {
  await close();
}
