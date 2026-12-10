import { defineMiddleware } from 'astro:middleware';
import { env } from 'cloudflare:workers';
import { connect, type Db } from './lib/db/client';

/** Provides `Astro.locals.db()`: connection opened on the first SQL query, closed after the response. */
export const onRequest = defineMiddleware(async (context, next) => {
  // Keep the promise, not the result, so two concurrent db() calls share the same client.
  let opening: ReturnType<typeof connect> | undefined;
  context.locals.db = async (): Promise<Db> => {
    opening ??= connect(env.HYPERDRIVE.connectionString);
    return (await opening).db;
  };
  try {
    return await next();
  } finally {
    // SQL queries run in the page frontmatter, before the HTML is sent.
    if (opening) await (await opening).close();
  }
});
