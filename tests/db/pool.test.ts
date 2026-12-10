import { sql } from 'drizzle-orm';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../../scripts/lib/db';

describe.skipIf(!process.env.DATABASE_URL)('script database pool (real database)', () => {
  it('should keep working when the server closes an idle connection', async () => {
    const { db, pool, close } = openDb();
    try {
      const pidOf = async () => (await db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]!.pid;
      const first = await pidOf();

      // What Neon does when it restarts its compute: the server ends a connection the pool keeps idle.
      const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await admin.connect();
      await admin.query('select pg_terminate_backend($1)', [first]);
      await admin.end();
      await vi.waitFor(() => expect(pool.totalCount).toBe(0));

      expect(await pidOf()).not.toBe(first);
    } finally {
      await close();
    }
  });
});
