import { handle } from '@astrojs/cloudflare/handler';
import { servePage } from './lib/stored-pages';

// A stored page is answered before Astro runs, so it never reaches the middleware nor opens the database.
export default {
  async fetch(request, env, ctx) {
    if (env.PAGES) {
      // A bucket that cannot be read leaves the page to Astro, as without a bucket, rather than failing it.
      const stored = await servePage(request, env.PAGES).catch(() => null);
      if (stored) return stored;
    }
    return handle(request, env, ctx);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
