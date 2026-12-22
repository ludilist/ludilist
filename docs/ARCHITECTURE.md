# Ludilist — Architecture

What Ludilist is, the rules it follows and how it is built. Decisions and their dates are in [DECISIONS.md](DECISIONS.md); coding rules are in [AGENTS.md](../AGENTS.md).

## Vision and principles

Ludilist is a multilingual directory of every board game: one clear page per game, gathering the key facts and linking to the sources. It is an index, not a copy: it shows the essentials and always cites where each piece of data comes from.

**What Ludilist is**

- A simple entry point to find a game and know within 10 seconds whether it suits you (players, play time, age, rating).
- Multilingual: French and English first, then every language; each reader sees content (reviews, critiques, videos, rules) in their own language first.
- Clear, very fast and designed for search engines (SEO) from the first line of code.

**What Ludilist is not**

- Not a game community site: no forums, no collections, no full copy of game pages.
- Not a copy of other sites: no copied texts or reviews (only title, source and link); Wikidata and Wikipedia only through their APIs.
- Not a shop or a price comparison site.

## Data and legal framework

Two automated sources: Wikidata, open data under CC0, and the infoboxes of the German, English and French Wikipedias, which fill in what Wikidata and Ludilist lack. Ludilist completes Wikidata, and corrects it, with facts it checks itself, and with the catalogues publishers send it. Game boxes come from Wikipedia.

| Source | Use | Conditions |
| --- | --- | --- |
| Wikidata API (SPARQL query service and `wbgetentities`) | Game facts: name, translated titles, year, players, play time, age, designers, artists, publishers, genres (as mechanics and categories), awards; publisher facts: country, founding and closing years, website, group, Wikipedia articles, logo; number of Wikimedia pages about the game (notability); the BGG id (P2339), which selects the games to import and matches them across sources | CC0, no attribution required but cited on every page; sequential calls with a pause, a User-Agent identifying Ludilist, `maxlag` respected for database lag, waiting up to 30 minutes (the query service's lag, which Wikidata also reports as `maxlag` but which only concerns edits, is not waited for); only items with exactly one BGG id, not shared with another item, and published games without a BGG id (see [Games without a BGG id](#games-without-a-bgg-id)) |
| Wikimedia Commons API (`imageinfo`) | The game's image named by Wikidata (P18): 500 px and 120 px thumbnails, author and license | Each image keeps its own license (CC BY, CC BY-SA, public domain…): shown with its author, license and a link to its file page; same call rules as Wikidata; a file without a stated license is left out |
| Wikipedia API (English, `pageprops` and `imageinfo`) | The game's box: the lead image of its English Wikipedia article when it is non-free (`page_image`), which is nearly always the box; shown before the Commons image | The box's rights stay with its publisher or illustrator: credited "© its rights holders" with a link to the file page, no license claimed, removed within 48 hours when a rights holder asks (`data/image-removals.json`); same call rules as Wikidata |
| Wikipedia API (German, English and French, `revisions` and `pageprops`) | Facts of the game's infobox: year, players, play time, age, designers, artists, publishers, mechanics and categories; the article's free lead image, when it shows the game | Facts only, never the text; the game page cites the article and links to it; same call rules as Wikidata; only games already linked to a Wikidata item, in their own article |
| BoardGameGeek (private connector) | Game facts, designers, artists, publishers, mechanics, categories, expansions, rating and rank | With BGG's permission; each value cites BGG, with the "Powered by BGG" logo and a link to the game's BGG page; rating never in JSON-LD; descriptions never shown |
| Ludilist writing | Summaries, translated titles, translated mechanics and categories, site copy; facts missing from Wikidata or wrong there (`ludilist-games.json`, private data), chosen with `pnpm report:gaps` among the best-known incomplete games; each entry names its game by exactly one id: its BGG id, its Wikidata item (for a game Wikidata knows without a BGG id), or, for a game a publisher catalogue created, its catalogue key; an entry named by a Wikidata item or a catalogue key waits until the Wikidata import or the catalogue has created the game, which runs first, and two entries naming the same game stop the seed | Our own content (CC BY-SA); every fact checked against the publisher or Wikipedia, never BGG, with its source listed in `checkedAgainst`; before Wikidata, except the game's name; its publishers come first, followed by the next source's local editions |
| Publisher catalogues | Players, play time and age as printed on the box; designers and artists when no other source has them; barcodes (EAN) of every edition, and the editions that have none. For games already known from Wikidata, their expansions, and the games Wikidata does not have, which a catalogue creates (see [Publisher catalogues](#publisher-catalogues)) | Sent by the publisher for the site; facts only, never prices or texts; the raw file stays out of every repository; cited under the publisher's name with a link to its website and the date it was sent |
| Publisher MEDIAPACK | Visuals of each box, by edition key (its barcode when known): front, back, 3D, contents, game in play, loaded by the publisher's catalogue connector | Given with the publisher's consent; hosted by Ludilist, never committed; credited "© <publisher>" with a link to the game's page on its site; removed within 48 hours on request |
| Publishers' websites (private connector) | Images of games no catalogue has images for: box, contents, game in play, each tagged by what it shows; kept on the game itself (`games.images`), as a website does not tell editions apart | Read on the game's page on the publisher's own website, hosted by Ludilist, never committed; credited "© <publisher>" with a link to that page and the day it was read; no fact and no text taken; removed within 48 hours on request |
| Shops' websites (private connector) | The box of a game no other source has an image for (`shop-*`, last in the image order) | Read on the game's page in the shop: the publisher's box image only, never the shop's own photos, prices, texts or barcodes; hosted by Ludilist, never committed; credited "© <publisher>" with a link to that page, the shop named among the page's sources with the day it was read, and left out of the JSON-LD `sameAs`; removed within 48 hours on request |
| Other sites | None so far | Texts and reviews: title, source and link only |

**Public and private.** This repository holds the site, the shared pipeline and the imports of open sources (Wikidata, Wikimedia Commons, Wikipedia): anyone can rebuild the same games on their own database (README, *Build your own database*). What comes from a relationship or is Ludilist's own work stays in Ludilist's private repository: the connectors of partner sources (publisher catalogues, and any partner API to come) with their data, Ludilist's summaries and checked facts (`ludilist-games.json`, loaded by `pnpm db:seed` from `PRIVATE_DATA_DIR`, see `scripts/lib/private-data.ts`), and production: its secrets, the weekly import and the data loads. Publishers gave their catalogues for the site, shown game by game, not as files to download. Without the private data, `pnpm db:seed` loads the term translations only; CI seeds `e2e/fixtures/ludilist-games.json`: the few games the key journeys use, with placeholder summaries.

Rules enforced in the code (detailed in [AGENTS.md](../AGENTS.md)):

1. Every displayed value carries its source (the source's name, linking to the game's page there).
2. A local copy is kept for speed, refreshed every week, without altering the values.
3. Summaries are written by Ludilist, in three paragraphs (what the game is, how it plays, who it is for); the first is the page's description in search results and in its JSON-LD. Summaries are written in our own words: no other site's text is shown, copied or closely paraphrased.
4. Tokens and database credentials live in environment variables, never in the repository.
5. External content (reviews, videos): title, source, language and link only.

**Removing an image.** A rights holder who asks gets its image removed within 48 hours. A Wikipedia box: add `{ "wikidata": "<Wikidata id>" }` to `data/image-removals.json` and merge; `pnpm import:wikidata --only <Wikidata id>` then fetches that game again without its box. A publisher's image is removed through the connector that loaded it, then its files are deleted from the image host and purged from the cache, so that their addresses stop answering too.

## Data pipeline

Every source goes through the same three steps, so adding a source means writing one adapter, not changing the site.

1. **Store.** A source's adapter turns each game into a normalized `SourceGame` (`src/lib/sources.ts`), stored in `source_records`, one row per source and external id. The record is normalized before storage.
2. **Link.** The record is attached to a Ludilist game through `game_identifiers`, first by its own id, then by the ids of other sources it states (`crossIds`, such as the BGG id given by Wikidata). An external id belongs to at most one game. When a record's own id is already linked, it stays on that game and a contradicting cross id is ignored. When a new record's cross ids point to several games, it is kept but merged nowhere: merging two different games by mistake is worse than a missing one.

   Two games found to be the same, after a person checked, are joined: every record, expansion and link goes to the game kept, and the other page's addresses redirect to it (`game_slugs`). Only this may give a game two ids of one source.
3. **Merge.** The game is rebuilt from all its records (`scripts/lib/merge.ts`), with the priority `ludilist > bgg > wikidata > catalogue-* > wikipedia-de > wikipedia-en > wikipedia-fr`, except for players, play time, age and image, where publisher catalogues come first (then, for the image only, the publisher's website, `site-*`, and after every other source a shop, `shop-*`), and for the name, which a Ludilist entry only uses as a label (`sourceRank` in `src/lib/sources.ts`); Ludilist's publishers, the original one, are followed by the next source's, the local editions, each once: each fact group (players, play time, image…) and each list (designers, publishers…) comes whole from the first source that has it, titles are chosen language by language, and the source of every value is stored in `games.provenance`. Ratings are never merged: `game_ratings` keeps one row per rating site. A record saved again unchanged leaves its game as merged and only moves its dates, so that loading `data/` takes minutes. The imports (Wikidata, Wikipedia, and the catalogue connectors) and the Ludilist seed go further: they load the stored records once, compare each fetched record with its stored one in memory, and only move the dates of those unchanged, in one statement per batch, as every write costs round trips to a distant database; after a change to the merge rules, the source priority or the open languages, `pnpm merge` rebuilds every game.

Lists (home page, game list, designer and publisher pages) put games with a Ludilist summary first, then complete pages (year and player count) before the others, each by notability: the number of Wikipedia and other Wikimedia pages about a game (Wikidata sitelinks) stands in for a rank.

### Data model

Every table hangs off `games`, one row per game page. A source never writes a game directly: it writes `source_records`, which `game_identifiers` attaches to a game (a link by `source` and `external_id`, not a foreign key), and the merge rebuilds the game and the tables marked *merged* from those records.

Identifiers:

- a game: `games.id`, internal, and in each language `game_translations.slug`, its URL, which never changes;
- a source record: its `source` and `external_id` (a Wikidata item, a Wikipedia article, or for a publisher catalogue the game's Wikidata item or the catalogue's own key for it);
- an edition (a box): its game and its edition key, its barcode when it has one, else its title's slug (unique within its game only, and unrelated to a catalogue game's own key);
- a barcode: `game_eans` holds the barcodes searched and cited, `game_editions` the boxes, one per edition key, each with its barcode when known.

```mermaid
erDiagram
    games |o--o{ games : "base_game_id (expansion of)"
    games |o--o{ games : "series_id (box of)"
    games ||--|{ game_translations : "one per open language"
    games ||--o{ game_slugs : "former addresses"
    games ||--o{ game_identifiers : "linked records"
    game_identifiers |o..|| source_records : "same source and external_id"
    source_records }o..o| catalogues : "source catalogue-slug"
    games ||--o{ game_eans : "merged: barcodes"
    games ||--o{ game_editions : "merged: boxes"
    game_editions }o..o| catalogues : "source catalogue-slug"
    games ||--o{ game_ratings : "one per rating site"
    games ||--o{ game_people : "merged"
    people ||--o{ game_people : "designer or artist"
    games ||--o{ game_publishers : "merged"
    publishers ||--o{ game_publishers : "publishes"
    publishers ||--o{ publisher_names : "other names"
    publishers |o--o{ publishers : "parent_id (group)"
    games ||--o{ game_terms : "merged"
    terms ||--o{ game_terms : "category, mechanic, award"
    terms ||--|{ term_translations : "one per language"
    games ||--o{ content_links : "reviews, videos, rules"

    games {
        serial id PK
        text name
        int base_game_id FK
        int series_id FK
        jsonb provenance "source of each value"
    }
    game_translations {
        int game_id PK
        text locale PK
        text slug UK "URL, never changes"
        text summary "written by Ludilist"
    }
    source_records {
        text source PK "wikidata, wikipedia-fr, catalogue-slug..."
        text external_id PK
        jsonb payload "SourceGame"
    }
    game_identifiers {
        text source PK
        text external_id PK
        int game_id FK
        boolean joined "from another page of the game"
    }
    game_slugs {
        text locale PK
        text slug PK
        int game_id FK
    }
    catalogues {
        text slug PK
        text name
        text website
    }
    game_eans {
        int game_id PK
        text ean PK
    }
    game_editions {
        int game_id PK
        text edition_key PK "barcode, else title slug"
        text ean "null when unknown"
        text source
        text title
        text_array languages
        jsonb images "publisher visuals"
    }
    game_ratings {
        int game_id PK
        text source PK
    }
    people {
        serial id PK
        text slug UK
        text wikidata_id UK
    }
    game_people {
        int game_id PK
        int person_id PK
        text role PK
    }
    publishers {
        serial id PK
        text slug UK
        text wikidata_id UK
        int parent_id FK
        text former_names "array, null unless renamed by hand"
    }
    publisher_names {
        text slug PK
        int publisher_id FK
    }
    game_publishers {
        int game_id PK
        int publisher_id PK
    }
    terms {
        serial id PK
        text kind "category, mechanic, award"
        text slug
    }
    term_translations {
        int term_id PK
        text locale PK
    }
    game_terms {
        int game_id PK
        int term_id PK
    }
    content_links {
        serial id PK
        int game_id FK
        text locale
        text url
    }
```

Solid lines are foreign keys; dotted lines are links by value (`source`, `external_id`). Every column is in `src/lib/db/schema.ts`.

### Games without a BGG id

Wikidata items without a BGG id are mostly traditional games and variants. Those listed by another game directory (Luding, Myludo, Tric Trac, Spiel des Jahres), or with a publisher, a designer or a date and at least one Wikimedia page, are imported too. Having no id in common with the known games, such an item is left out when a game of the same name, in any language, has the same year or either year is unknown (`scripts/lib/namesakes.ts`): a missing game is better than a duplicate.

Wikidata genres become mechanics and categories through `data/wikidata-genres.json`. Awards keep their own name in every language; selections of candidates are left out.

### Publishers

A publisher is identified by its Wikidata item, then its BGG id, then its name. Infoboxes name publishers in many ways ("Kosmos", "Kosmos-Verlag", "Franckh-Kosmos"), so each name is tied to an item when it can be (`src/lib/wikipedia/publishers.ts`): the item of the article its link leads to, or else the one Wikidata publisher of the game it matches. The name must match the item, word for word, legal forms and generic words aside ("Kosmos" is in "Franckh-Kosmos", "Ravensburger Spieleverlag GmbH" is Ravensburger): a link to a parent company ("[[Schmidt Spiele|Blatz Spiele]]") keeps the brand apart, a longer name ("Eagle-Gryphon Games" for Eagle Games) is not tied, and a person, a game or a place is never a publisher. A tied publisher takes its Wikidata name.

The other names a tied publisher was given are kept as slugs (`publisher_names`), so that a source naming it so without a link finds it; so is the name of an untied publisher with exactly the significant words of one tied publisher ("Zoch" for Zoch Verlag). After each import and `pnpm merge`, a publisher named like one of them is folded into it (`foldPublishers` in `scripts/lib/publishers.ts`): its games move over, and its page redirects (301) to the publisher's. A name given to two different items leads to neither.

A publisher that changed its name is listed by hand in `publisher-names.json` (private data): the address of the page kept, its current name, its former names, its Wikidata item and where this was checked. `pnpm db:seed` applies the list last (`scripts/lib/publisher-names.ts`): the pages of the other names are folded into the page kept and redirect to it, its former names are shown on it and in its JSON-LD (`alternateName`), and no source renames it afterwards. The loading stops, changing no publisher, when a name belongs to a publisher with another Wikidata item. `pnpm report:publisher-names` suggests entries: the publishers of the games read from Wikidata whose names and aliases match several pages. An edition keeps the publisher name its source gives for the box.

A publisher known by its item shows the item's country (named in the reader's language with `Intl.DisplayNames`), founding year, website, group (linked when Ludilist has its page), Wikipedia article (the reader's language, else English) and Commons logo with its credit (`pnpm import:publishers`, after the other imports). Its closing year is shown only when none of its games is more recent: Wikidata closes a publisher when it is bought, while its brand goes on publishing. The page's JSON-LD `Organization` carries the same facts.

### Infobox reading

`src/lib/wikipedia` reads infoboxes without trying to be clever: each reader knows a few forms (`2 bis 4`, `30–45 minutes`, `ab 8 Jahren`) and gives up on the rest, because a missing value is better than a wrong one. Approximate dates, "2 or 4 players", ranges that depend on the edition and doubtful names are left out. Articles with several game infoboxes (series) are skipped, and redirects are not followed. Types, genres, mechanics and themes are translated by `data/term-aliases.json`, whose targets are the terms of `data/terms.json`; an unknown wording is dropped. A lead image is kept only when the infobox shows it or its file is named after the game, and when it illustrates no other game.

Infobox values agree with Wikidata on most games but not all: editions and expansions differ, play times most of all. They are used only where the sources before them have nothing, and always cite their article.

### Publisher catalogues

Publishers send their game list, each in its own format. A private connector (`catalogue-<slug>`, one source per publisher, kept with the partner data in Ludilist's private repository) reads it, has each line matched by hand to a game, and writes `SourceGame` records through the shared pipeline, like any source: facts for games the site already has, new games it does not have (keyed by their smallest barcode when first created, a key kept through renames and new editions, so that their page stays), and expansions under their base game. It also fills the table `catalogues` (the publisher's name, website and the date it sent the catalogue), under which the game pages cite it. Records a catalogue no longer lists are removed, and a game left without any record goes with them.

The merge gathers the barcodes of every catalogue in `game_eans`: a game page lists them and the search box finds a game by the barcode of any edition, typed with or without spaces. A game page links to the game's page on the publisher's website, from the source citation and a link of its own. Every barcode is also an edition of its game (`game_editions`), and so is a box without a known barcode (an old edition, a booster, a shop-only product): an edition is identified by its game and its edition key, its barcode when known, else the slug of its title (`ean` is optional). An edition is one box, with its languages, format (Mini, Géant, XL, Deluxe), release date, size and contents (a list of components; other languages translate each component whose words are all known, `src/i18n/contents.ts`, and keep the others in French, whole). The release date is the box's, often a reprint's, never the year of a game Wikidata knows; a new game takes the oldest release date of its editions as its year, until Wikidata knows it. The merge gathers the editions of every source, one per edition key. A game page lists the editions in the reader's language and folds the others in a `<details>` block, all of them kept for the languages to come. Categories are a list like the others: the highest-priority source that has some gives all of them, so a game Wikidata classifies keeps its categories. A person first created with a name in capitals takes the spelling of the next source that writes it normally (`scripts/lib/upsert.ts`).

### Expansions

An expansion is a game page of its own, linked to its base game (`games.base_game_id`). Wikidata states it with P8646 ("expansion of"): the import lists the expansions of the games it keeps, whatever their own type, after the games so that their base is known, and without the namesake rule, as an expansion is often named like its base. A catalogue line reviewed `expansion` creates one under its known base game. The base is named in the record (`SourceGame.expansionOf`) by its Wikidata item, or by the key of a game the same catalogue created, taken like any fact by source priority (`provenance.baseGame`), and resolved by the merge; an expansion saved before its base is linked when the base arrives.

The base game's page lists its expansions, an expansion's page links to its base (also in the breadcrumb and in JSON-LD, `isPartOf` and `hasPart`), and every list shows expansions among games with an "Expansion" label. An expansion is indexable with its player count alone, its base giving the context (a catalogue's expansion has no original year), but it does not count towards the games that make a designer or publisher page indexable.

Because the merge always starts from the stored records, the order in which sources arrive does not matter, and `pnpm merge` rebuilds every game without calling any source (after a rule change or when a language opens).

### Series

Some games are sold as many boxes, each playable alone, and a source also has a page for all of them together. That page stands for the series: each box keeps a page of its own, tied to it by `games.series_id`. The list is made by hand (`scripts/lib/series.ts`), never guessed from names, and no source sets it: the merge leaves it as it is.

The series page says it is a series and lists its boxes, oldest first; a box's page links to its series (also in the breadcrumb and in JSON-LD, `isPartOf` and `hasPart`), and lists show the series with a "Series" label. A series is neither an expansion nor a box of another series.

## Architecture and stack

Astro on Cloudflare Workers, with a PostgreSQL database. Astro serves plain HTML with no JavaScript by default, which fits a fast, SEO-driven reading site.

| Component | Choice | Why |
| --- | --- | --- |
| Site | Astro 7, TypeScript, server rendering with Cloudflare cache | Plain HTML, JavaScript only on interactive elements; pages rendered on first visit then served from cache |
| Style | Tailwind CSS 4, self-hosted fonts (Fontsource) | Record-sheet design: tokens and crayon marks (grain, scribble, ring masks) in `src/styles/global.css`, box tracks computed in `src/lib/tracks.ts`; fonts Atkinson Hyperlegible Next, Shantell Sans and JetBrains Mono; no third-party font request |
| Languages | i18n routing, `/fr/...` and `/en/...` URLs with translated segments and game slugs | Adding a language = one more dictionary in `src/i18n` |
| Database | PostgreSQL 18, Drizzle ORM | Built-in search (accents, typos via `pg_trgm`), scales without changing tools |
| Site ↔ database link | Cloudflare Hyperdrive | Pooled, fast connections from Workers to the database; each page reads the database in a single query, as every round trip to a distant database costs time (`getGame`, `listGames`, `getDesigner`…, budgets checked by `tests/db`) |
| Import | Node scripts in the repository, one per open source (`scripts/wikidata-import.ts`, `scripts/wikipedia-import.ts`, `scripts/publishers-import.ts`) and for Ludilist's own data (`scripts/seed-ludilist.ts`), feeding the shared pipeline (see below); partner sources are private connectors writing the same `SourceGame` records. Production's weekly import (about 45 minutes: every game is fetched again, but only the records that changed are written) and its data loads run from Ludilist's private repository, which holds the production secrets; a fork runs the same scripts against its own database | No production secret in this repository; the open-source imports stay reproducible by anyone |
| Images | The publisher's own images when it gave them (hosted by Ludilist on its image bucket as WebP, 1200 px and 160 px, kept per box (edition key) in `game_editions.images`; the page's gallery is built from the boxes by `src/lib/gallery.ts`, each image captioned with what it shows; the bucket answers with CORS headers for `crossorigin="anonymous"`), else the game's box from Wikipedia, else its Commons image; thumbnails served by Wikimedia (`upload.wikimedia.org`, `thumb.wikimedia.org`) at its standard widths, credited under the image and in the JSON-LD `ImageObject`; loaded with `crossorigin="anonymous"`, so no Wikimedia cookie is sent or stored | Nothing to store or resize; the frame's fixed 4:3 ratio and the list's fixed thumbnail size prevent layout shifts |
| Tests | Vitest for logic, Playwright for key journeys on desktop and mobile, key page checks on every PR; Lighthouse on `main`, and on a PR unless it only changes `data/`, `docs/`, `tests/`, `scripts/` or a root Markdown file | The PR shows whether something breaks or slows down, and a data-only PR does not wait for Lighthouse |
| Tooling | Node 24 and pnpm 11 through mise, script logs with pino | Same environment locally and in CI |

Known limits:

- Astro is built for content sites; a very interactive part (accounts, personal lists) will remain possible but less natural than with Next.js.
- The 150,000 pages are not generated when the site is built: they are rendered on demand, or ahead of time into an optional bucket (see [Pages stored ahead of time](#pages-stored-ahead-of-time)), then cached.
- Cloudflare is not a full Node runtime and limits CPU time per request: compatible libraries and light pages.

Rejected alternatives: Next.js + Vercel (React loaded on every page, harder to keep very fast), Cloudflare D1 database (SQLite, weaker search, lock-in at Cloudflare).

### Pages stored ahead of time

A page missing from the cache is rendered on request: the Worker opens a database connection and queries it, which can take more CPU time than a Worker allows, and wakes the database. So the Worker first looks the page up in an optional bucket of pages rendered ahead of time, outside the Worker (binding `PAGES`, which `wrangler.jsonc` does not declare). Without it, every page is rendered on request, as before.

- The Worker has its own entry point (`src/worker.ts`, the `main` of `wrangler.jsonc`): it answers with the stored page before Astro runs, so a stored page never reaches the middleware nor opens the database. When the bucket does not hold the page, or cannot be read, Astro's handler renders it.
- Keys (`pageKey` in `src/lib/stored-pages.ts`): `pages/` followed by the path, plus `?page=N` for the pages after the first of a list; `robots.txt` and the sitemaps are stored too. Only GET and HEAD requests with no query, or exactly `?page=N` with N > 1, are looked up. The root redirect, the API, filtered lists, redirects and 404s are never stored and stay rendered by Astro.
- Pages are stored gzipped and served as stored, with their ETag: a matching `If-None-Match` gets a 304, and the rare client that does not accept gzip gets the page decompressed. A stored page carries the same cache lifetime and `pages` tag as a rendered one, so the cache keeps it in front of the bucket and a purge reaches it.
- `pnpm render:pages` (`scripts/render-pages.ts`) fills the bucket from outside the Worker: it runs the built site locally with wrangler against the database, fetches every canonical page (`listPageAddresses` in `scripts/lib/page-addresses.ts`) and stores the ones whose gzipped body changed, compared by MD5 with the bucket's own (`scripts/lib/render-run.ts`). It removes the pages no longer listed and purges the cache when anything changed; it marks the purge as pending in the bucket before its first write and clears the mark once purged, so a run that stopped before purging is followed by a purge at the next run, even one that changes nothing. A page that fails keeps its stored copy and makes the run fail; a list shorter than half the bucket, or removing more than 5% of it without `--allow-deletions`, stops the run before any write. Pages are gzipped the same on every machine (`gzipPage` in `scripts/lib/page-store.ts`), so a page that did not change is never written again. `--out <dir>` renders into a local folder instead.

## SEO and performance

Every game page must be findable on Google in every language and display in under a second; these are acceptance criteria for every PR, not finishing touches.

**Performance**

- Pages served as HTML from the cache (CDN), with no browser-side JavaScript. Pages and sitemaps stay cached for 30 days, then are served for 30 more while they are rendered again in the background (`src/lib/cache.ts`), as the data only changes with an import or a data load, which purge the pages they changed through `POST /api/purge`, authorized by the `PURGE_TOKEN` Worker secret; every cached response also carries the `pages` tag, to empty the whole cache. Workers Cache keeps cached pages across deployments (`cross_version_cache` in `wrangler.jsonc`), and a deployment empties the cache only when a cached page points to a file the new build no longer has, or when asked: styles are inlined in each page (`build.inlineStylesheets` in `astro.config.mjs`), so a cached page only refers to fonts, whose addresses change with their files alone. An import or a data load purges only the pages it changed: a page also carries the tag of each game it shows (`game:<id>`), and a designer or publisher page its own (`person:<id>`, `publisher:<id>`); `pnpm purge:changed` notes the games before the load, then purges the tags of those changed, added or deleted (`games.changed_at`), with the game lists and the sitemaps, and the page of each publisher whose Wikidata facts changed. Few renders also keep the database idle most of the time.
- Resized images, lazy loading, fixed dimensions to avoid layout shifts.
- Mobile Lighthouse ≥ 95 in all 4 categories, checked by CI (on `main`, and on every PR that touches the site) as the median of 3 runs after a warm-up run; Core Web Vitals in the green (LCP < 2.5 s, CLS < 0.1, INP < 200 ms).
- Measured at the end of v0: 100 in all 4 categories on a game page (LCP 0.9 s, CLS 0).

**Search engines**

- Readable, stable URLs, with one slug per language: `/fr/jeux/les-aventuriers-du-rail`, `/en/games/ticket-to-ride`.
- A game's slug in a language comes from its translated title, or from its original name when there is no translation. It is fixed when that language's row is created (with the game, or at the next import when a language opens) and never changes afterwards: a translated title found later updates the displayed title, not the URL. A slug taken in that language gets the year, then the game's Ludilist id.
- `hreflang` tags to every language plus `x-default`, canonical URL, unique title and description per page.
- schema.org structured data (`Game`, breadcrumb), without aggregate rating: Google forbids reusing another site's ratings there.
- Split XML sitemaps with every language version, `robots.txt`, Open Graph tags. A game's `lastmod` is the day what its page shows last changed (`games.changed_at`: a merge giving another result, fingerprinted in `merge_hash`, or a new summary), not the day its sources were last read (`updated_at`, the page's "recorded on" date), so search engines can trust it.
- Internal linking: game → designers, publishers, mechanics, similar games.
- Publication threshold: a game page is offered to search engines only with its year and player count; thinner pages stay reachable but carry `noindex` and are left out of the sitemaps.
- Designer and publisher pages (`/fr/auteurs/antoine-bauza`, `/en/publishers/days-of-wonder`) use the slug stored with the name, the same in every language and never changed; the page of a publisher folded into another redirects to it (see [Publishers](#publishers)). They are offered to search engines from two publishable games (`MIN_INDEXED_GAMES` in `src/lib/credits.ts`): with one game a page says no more than that game's page. Illustrators only get a page once they have designed a game. A designer or artist is recognized by their Wikidata item, then their BGG id, then their name (`upsertNamed` in `scripts/lib/upsert.ts`): a person found keeps their slug and gets the ids they lacked, and two namesakes with different items are two people, the second under a slug suffixed with their item; a designer's page links to their Wikidata item, also in the JSON-LD `sameAs`. Sources that give only names (catalogues, Wikipedia) still match by name, so another spelling stays another person.
- Search and criteria on the game list (`src/lib/filters.ts`) live in the address, with parameter names shared by every language (`?q=azul&players=2`): a plain GET form, no JavaScript. Each search has one address (empty, invalid or misordered parameters redirect to it), and every filtered list carries `noindex`: only the full list and its pages are offered to search engines. robots.txt also keeps crawlers off filtered lists (one `Disallow` per criterion, from `FILTER_PARAMS`), as each new combination is rendered from the database; criteria always come before `page` in the address, so the pages of the full list stay crawlable.
- Ludilist's own content (summaries, translated titles, translated categories): Google penalizes pages that only repeat another site, so this is what makes each page worth more than a copy.

## Multilingual content

The site accepts any language, even though only French and English open at first. On each game page, content in the reader's language comes first, then English, then the others.

- A game's facts do not depend on any language; titles, slugs, summaries and category names are stored per language, falling back to the original name when a translation is missing.
- Each external piece of content linked to a game (review, video, rules, playthrough) is stored with its language, type, source and date.
- Adding a language = translating the interface and categories, then opening its URLs; no structural change.
- A language is opened to Google only once its interface is translated and it has its own content; otherwise Google would see empty or duplicate pages.
- YouTube videos through the official embedded player; never the full text of a review.
