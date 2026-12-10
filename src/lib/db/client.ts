import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;

/**
 * Opens a connection for one request. On Cloudflare, Hyperdrive keeps the connection pool,
 * so we create one client per request and close it at the end (see `src/middleware.ts`).
 */
export async function connect(connectionString: string): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  return { db: drizzle(client, { schema }), close: () => client.end() };
}
