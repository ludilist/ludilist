import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// A clone of the public repository alone (a fork) has no private data: the seed must say so and still load the
// term translations.
describe.skipIf(!process.env.DATABASE_URL)('seed without the private data (real database)', () => {
  const empty = mkdtempSync(join(tmpdir(), 'ludilist-no-private-data-'));
  afterAll(() => rmSync(empty, { recursive: true, force: true }));

  const run = (script: string) =>
    spawnSync('pnpm', ['exec', 'tsx', script], { env: { ...process.env, PRIVATE_DATA_DIR: empty, LOG_LEVEL: 'info' }, encoding: 'utf8' });

  it('should load only the term translations and succeed when the Ludilist games are missing', () => {
    const result = run('scripts/seed-ludilist.ts');

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('No private data');
    expect(result.stdout).toContain('"games":0');
  });
});
