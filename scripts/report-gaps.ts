/**
 * Lists the best-known games that miss a fact (year, players, play time, age), to check by hand against the
 * publisher or Wikipedia, never BGG, and add to `ludilist-games.json` (private data).
 *
 * Usage: pnpm report:gaps [--limit 100]
 *
 * Prints one tab-separated line per game: notability, BGG id, Wikidata id, name, missing facts.
 */
import { parseArgs } from 'node:util';
import { openDb } from './lib/db';
import { listGaps } from './lib/gaps';

const { values } = parseArgs({ options: { limit: { type: 'string', default: '100' } } });

const { db, close } = openDb();
try {
  const gaps = await listGaps(db, Number(values.limit));
  const lines = gaps.map((g) => [g.notability, g.bggId ?? '-', g.wikidataId ?? '-', g.name, g.missing.join(',')].join('\t'));
  process.stdout.write(['notability\tbgg\twikidata\tname\tmissing', ...lines].join('\n') + '\n');
} finally {
  await close();
}
