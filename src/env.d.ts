/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    db: () => Promise<import('./lib/db/client').Db>;
  }
}

declare namespace Cloudflare {
  interface Env {
    // Worker secret, set with `wrangler secret put` (see src/pages/api/purge.ts); absent in local development.
    PURGE_TOKEN?: string;
    // Pages rendered ahead of time (see src/worker.ts); without it, every page is rendered on demand.
    PAGES?: R2Bucket;
  }
}

// Font packages ship CSS only: their side-effect imports have no type declarations.
declare module '@fontsource/*';
declare module '@fontsource-variable/*';
