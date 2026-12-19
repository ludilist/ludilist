# Ludilist

Multilingual board game directory: one page per game, aggregated data that always cites its source.

Language: code, comments, commits, PRs and everything on GitHub are in English. Site copy lives per locale in `src/i18n/*.ts`.

This file is read by coding agents (Codex, Cursor, Copilot…). Claude Code users: create a local, uncommitted `CLAUDE.md` containing `@AGENTS.md`.

## Goals that apply to every change

- **Fast**: server-rendered, cached HTML, no browser-side JavaScript unless truly needed (a targeted Astro island). Mobile Lighthouse ≥ 95 in all 4 categories, checked by CI.
- **SEO first**: readable, stable URLs (a game's `slug` never changes), `hreflang` to every language + `x-default`, canonical, unique title/description, JSON-LD (`Game`, `BreadcrumbList`), sitemaps. SQL queries run in the page frontmatter (the connection is closed after rendering, see `src/middleware.ts`).
- **Multilingual**: nothing is hard-coded in pages; copy lives in `src/i18n/*.ts`, URL segments in `src/i18n/locales.ts`. External content (reviews, videos…) shows in the reader's language first, then English, then the others.

## Data rules (source licenses, non-negotiable)

- **BoardGameGeek** is a source, with BGG's permission, through a private connector: its values cite BGG, with the "Powered by BGG" logo and a link to the game's BGG page; its rating, votes and rank never in JSON-LD; its descriptions never shown.
- **Summaries** are written by Ludilist (`game_translations.summary`), never taken from another site: three paragraphs, what the game is (type, idea, players, age, duration, at most 160 characters, also the page's description in search results), how it plays, who it is for. They are written in our own words: no other site's text is shown, copied or closely paraphrased.
- No `aggregateRating` in JSON-LD: Google forbids reusing another site's ratings there.
- External content: title, source, language and link only, never the content itself.
- Wikidata, Wikimedia Commons and Wikipedia only through their public APIs (`scripts/lib/wikidata-fetch.ts`, `scripts/lib/wikimedia-images-fetch.ts`, `scripts/lib/wikipedia-fetch.ts`): sequential calls with a pause, the Ludilist User-Agent, `maxlag` respected for database lag (the query service's lag, which only concerns edits, is not waited for). From Wikipedia articles, only infobox facts are taken, never the text. A Commons image is always shown with its author, license and a link to its file page; a file without a stated license is not used. Every game page cites the sources of its values (`games.provenance`). A game box (from Wikipedia) is credited to its rights holders and removed within 48 hours when one asks (procedure: `docs/ARCHITECTURE.md`, *Removing an image*).
- Publisher catalogues (loaded by private connectors, see below): only facts (players, play time, age, designers, artists, categories, EAN, and per edition its languages, format, release date, box size and contents, as a list of components, never the publisher's prose) and the link to the game's page on the publisher's own website; never prices, commercial terms or marketing texts, and never the raw file the publisher sent. A catalogue game is cited under the publisher's name (table `catalogues`) with a link to its website. A publisher's images come from the publisher itself: files it gave, or the game's page on its own website. Failing any other image, the box comes from the game's page in a shop: the publisher's box image only, never the shop's own photos, prices, texts or barcodes. They are hosted by Ludilist (never committed), with "© <publisher>" and a link to the page they come from, and removed within 48 hours when a rights holder asks.
- The cache purge token (`PURGE_TOKEN`) and database credentials never go into the repository or into a message.
- **Public and private**: this repository holds the site, the shared pipeline and the imports of open sources (Wikidata, Commons, Wikipedia), which anyone can run. Ludilist's private repository holds what comes from a relationship or is Ludilist's own: partner connectors (publisher catalogues, BoardGameGeek, partner APIs) and their data, Ludilist's summaries and checked facts (`ludilist-games.json`, read by `db:seed` from `PRIVATE_DATA_DIR`, see `scripts/lib/private-data.ts`), and production (secrets, the weekly import, data loads). Without it, `db:seed` loads the term translations only; CI seeds `e2e/fixtures/ludilist-games.json`, a few games with placeholder summaries. Never commit private data, nor a real publisher's file names, columns or barcodes, nor BGG's answers, in tests: use invented ones.

## Stack

Astro 7 (server rendering + Cloudflare route cache via `Astro.cache.set`), Tailwind 4, Cloudflare Workers, PostgreSQL (through Cloudflare Hyperdrive in production), Drizzle ORM, Vitest. Node 24 and pnpm 11, declared in `.mise.toml` (`mise install`). Script logs with pino (`scripts/lib/log.ts`, level via `LOG_LEVEL`).

## Commands

```sh
pnpm dev          # site on http://localhost:4321 (local database, see README)
pnpm check        # types (wrangler types + astro check)
pnpm test         # unit tests, plus tests/db when DATABASE_URL is set (migrated database)
pnpm build && pnpm preview   # production build locally (http://localhost:4322)
pnpm build && pnpm test:e2e  # key journeys in Chromium, desktop and mobile (seeded database; once: pnpm exec playwright install chromium)
pnpm db:generate  # new migration after changing src/lib/db/schema.ts
pnpm db:migrate   # applies migrations (DATABASE_URL)
pnpm db:seed      # term translations, and ludilist-games.json (private data): our summaries and checked facts (above Wikidata and Wikipedia), by BGG id, Wikidata item or catalogue key; then the publisher renames checked by hand (publisher-names.json, private data)
pnpm report:gaps [--limit 100]           # best-known games missing a fact, to check by hand for ludilist-games.json (private data)
pnpm report:publisher-names              # publishers that may have several pages under different names, to check by hand for publisher-names.json (private data)
pnpm import:wikidata [--limit 200] [--only Q1,Q2]   # Wikidata import (no token needed); --only refreshes just those games
pnpm import:wikipedia [--limit 200]      # infobox facts and free images for the games imported from Wikidata
pnpm import:publishers                   # country, dates, website, group, articles and logo of publishers known on Wikidata
pnpm merge        # rebuilds every game from its stored source records, without calling any source (after changing the merge rules or opening a language)
```

## Way of working

- One task = one branch = one PR to `main`. `main` always stays deployable.
- CI (`.github/workflows/ci.yml`) runs types, tests, build, key page checks and Lighthouse (on `main`, and on a PR unless it only changes `data/`, `docs/`, `tests/`, `scripts/` or a root Markdown file). The imports run from a developer's machine; production's weekly import and data loads run from Ludilist's private repository. Script logs may end up in CI logs, so scripts log counts and ids only, never credentials or source payloads.
- Architecture and principles live in `docs/ARCHITECTURE.md`, decisions in `docs/DECISIONS.md`: update them in the same PR whenever a decision changes.
