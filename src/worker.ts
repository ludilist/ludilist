import { handle } from '@astrojs/cloudflare/handler';
import { servePage } from './lib/stored-pages';

// A stored page is answered before Astro runs, so it never reaches the middleware nor opens the database.
export default {
  async fetch(request, env, ctx) {
    if (env.PAGES) {
      const stored = await servePage(request, env.PAGES);
      if (stored) return stored;
    }
    return handle(request, env, ctx);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
