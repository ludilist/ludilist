import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../../src/lib/db/schema';
import { log } from './log';

/** Connection for the scripts run in Node (migrations, seed, import). */
export function openDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is missing (see .env.example).');
  const pool = new pg.Pool({ connectionString, max: 4 });
  // A connection the server closes while idle (Neon restarting its compute, for instance) would otherwise
  // crash the whole script; the pool drops it and opens a new one for the next query.
  pool.on('error', (err) => log.warn({ err: err.message }, 'Idle database connection lost'));
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}
