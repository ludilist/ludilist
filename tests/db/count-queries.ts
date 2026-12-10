import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import * as schema from '../../src/lib/db/schema';

/**
 * A database handle on `pool` that counts the SQL queries it sends: in production each one is a round trip to a
 * distant database, so a page's queries are budgeted.
 */
export function countingDb(pool: pg.Pool) {
  let queries = 0;
  const db = drizzle(pool, { schema, logger: { logQuery: () => void queries++ } });
  return {
    db,
    /** Runs `read` and returns how many queries it sent. */
    async queriesOf(read: (counted: typeof db) => Promise<unknown>): Promise<number> {
      const before = queries;
      await read(db);
      return queries - before;
    },
  };
}
