import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { openDb } from './lib/db';
import { log } from './lib/log';

const { db, close } = openDb();
await migrate(db, { migrationsFolder: 'drizzle' });
await close();
log.info('Migrations applied');
