# Ludilist

The board game directory, in French and English (then more languages): one clear page per game, with aggregated data that always cites its source.

- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); decisions: [docs/DECISIONS.md](docs/DECISIONS.md)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md); rules for coding agents: [AGENTS.md](AGENTS.md)
- Security: [SECURITY.md](SECURITY.md)

## Run locally

Requirements: [mise](https://mise.jdx.dev) (installs Node 24 and pnpm 11 from `.mise.toml`) and Docker.

```sh
# 1. Local PostgreSQL database
docker run -d --name ludilist-db -p 5432:5432 \
  -e POSTGRES_USER=ludilist -e POSTGRES_PASSWORD=ludilist -e POSTGRES_DB=ludilist postgres:18

# 2. Tools, dependencies and configuration
mise install
pnpm install
cp .env.example .env

# 3. Tables, then 200 games from the open sources (a few minutes, see below)
pnpm db:migrate
pnpm import:wikidata --limit 200
pnpm import:wikipedia --limit 200
pnpm import:publishers
PRIVATE_DATA_DIR=e2e/fixtures pnpm db:seed   # term translations, and placeholder summaries for the key journeys

# 4. Site
pnpm dev   # http://localhost:4321

# 5. Key journeys in a browser (production build, seeded database)
pnpm exec playwright install chromium   # once
pnpm build && pnpm test:e2e
```

## Build your own database

Every game on Ludilist starts from open sources, and this repository holds everything needed to import them: anyone can rebuild the same catalogue of games on their own database, from their own machine.

```sh
pnpm db:migrate
pnpm import:wikidata      # every board game and expansion on Wikidata (CC0); `--limit 200` to try
pnpm import:wikipedia     # infobox facts and free images of the German, English and French articles; the longest step
pnpm import:publishers    # country, dates, website, group and logo of the publishers known on Wikidata
pnpm db:seed              # translations of mechanics and categories
```

Each import calls the public Wikimedia APIs one request at a time, as their rules ask, and writes only the records that changed: running it again refreshes the database. `pnpm merge` rebuilds every game from the stored records without calling any source.

What such a database lacks is what Ludilist does not take from open sources: its own summaries and the facts it checked by hand (`ludilist-games.json`, loaded by `pnpm db:seed` from `PRIVATE_DATA_DIR`), and the catalogues publishers sent it, loaded by private connectors through the same pipeline (`SourceGame` records, see `scripts/lib/upsert.ts`). `PRIVATE_DATA_DIR=e2e/fixtures pnpm db:seed` loads the few games, with placeholder summaries, that the key journeys use. Wikidata values always win over Ludilist's. `pnpm report:gaps [--limit 100]` lists the best-known games still missing a year, player count, play time or age: the next ones to check.

## Render pages ahead of time

The site can serve pages rendered ahead of time from a bucket, instead of rendering them on request (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#pages-stored-ahead-of-time)). `pnpm render:pages` runs the built site locally with wrangler, against `DATABASE_URL`, renders every page and stores the ones that changed:

```sh
pnpm build
pnpm render:pages --out pages   # into a local folder, as gzipped files, to look at them
pnpm render:pages               # into any S3-compatible bucket (PAGES_* in .env.example), then purges the site's cache (PURGE_TOKEN, SITE_URL)
```

Running it again writes only the pages that changed. It exits with an error when a page could not be rendered (that page keeps its stored copy), and stops before writing anything when the list of pages looks wrong: fewer than half as many pages as stored, or more than 5% of the stored pages to remove without `--allow-deletions`. `--commit <sha>` records the commit the pages were rendered from once every page rendered, and `--print-commit` prints it.

## Layout

| Folder | Content |
| --- | --- |
| `src/pages` | Routes: `/[lang]`, `/[lang]/jeux`, `/[lang]/jeux/[slug]` (segments translated per language), sitemaps, robots.txt |
| `src/i18n` | Languages, translated URL segments, interface copy |
| `src/lib/db` | Database schema (Drizzle) and connection |
| `src/lib/wikipedia` | Reading of Wikipedia infoboxes |
| `scripts` | Migrations, Ludilist games loading, Wikidata and Wikipedia imports, source pipeline (store, link, merge) |
| `data` | Translations of mechanics and categories, infobox wording (`term-aliases.json`) and Wikidata genres (`wikidata-genres.json`) matched with these terms |
| `drizzle` | Generated SQL migrations |
| `tests`, `e2e` | Unit and database tests (Vitest); key journeys in a browser (Playwright) |

## Data and licenses

- Code: [MIT](LICENSE) license.
- Summaries and translations written by Ludilist: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Game data: [Wikidata](https://www.wikidata.org), under CC0, completed by facts Ludilist checked itself (CC BY-SA 4.0), then by the facts of [Wikipedia](https://www.wikipedia.org) infoboxes, cited on each page.
- Game images: the box from [Wikipedia](https://en.wikipedia.org) when there is one, its rights left to its holders and removed on request; else [Wikimedia Commons](https://commons.wikimedia.org), each under its own license, credited under the image.

File-by-file details: [data/LICENSE.md](data/LICENSE.md).
