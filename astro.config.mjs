// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { cacheCloudflare } from '@astrojs/cloudflare/cache';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://ludilist.com',
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  trailingSlash: 'never',
  // Styles go inside each page: a cached page then never points to a stylesheet a later deployment removed.
  build: { inlineStylesheets: 'always' },
  i18n: {
    locales: ['fr', 'en'],
    defaultLocale: 'fr',
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false },
  },
  // No sessions: the site has no accounts and no cart.
  session: false,
  cache: { provider: cacheCloudflare() },
  vite: { plugins: [tailwindcss()] },
});
