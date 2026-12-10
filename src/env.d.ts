/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    db: () => Promise<import('./lib/db/client').Db>;
  }
}

// Worker secret, set with `wrangler secret put` (see src/pages/api/purge.ts); absent in local development.
declare namespace Cloudflare {
  interface Env {
    PURGE_TOKEN?: string;
  }
}

// Font packages ship CSS only: their side-effect imports have no type declarations.
declare module '@fontsource/*';
declare module '@fontsource-variable/*';
