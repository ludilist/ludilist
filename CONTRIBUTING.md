# Contributing to Ludilist

Thanks for helping! Ludilist is a multilingual board game directory. Contributions of code, translations and game summaries are welcome.

## Getting started

Follow [Run locally](README.md#run-locally) in the README: `mise install`, a local PostgreSQL database, then `pnpm dev`.

## How we work

- One task = one branch = one pull request to `main`. Branch prefixes: `feat/`, `fix/`, `chore/`, `docs/`, `refactor/`.
- Everything on GitHub is in English: code, comments, commits, pull requests and issues.
- Site copy is never hard-coded: add every new text to each locale in `src/i18n/*.ts`.
- Add or update tests with every change, and run `pnpm check && pnpm test` before pushing (and `pnpm build && pnpm test:e2e` when a page changes). CI also builds the site, checks key pages, runs the key journeys in a browser and requires a mobile Lighthouse score of at least 95 (skipped on a pull request that only changes `data/`, `docs/`, `tests/`, `scripts/` or a root Markdown file, checked again on `main`).
- If your change alters a project decision, add a row to [docs/DECISIONS.md](docs/DECISIONS.md) and update [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) if needed, in the same pull request.

## Data rules

Ludilist takes its game data from Wikidata, from facts it checks itself and from Wikipedia infoboxes. The rules in [AGENTS.md](AGENTS.md#data-rules-source-licenses-non-negotiable) are non-negotiable: in particular, no copied third-party content (only title, source, language and link). Game boxes are shown credited to their rights holders and removed on request (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#data-and-legal-framework)).

### Completing game facts

Ludilist's summaries and checked facts are kept outside this repository. To suggest a fact or a summary, write to contact@ludilist.com with the game, the facts, and the publisher or Wikipedia pages you checked them on, never BoardGameGeek. Traditional games without a publication year (chess, checkers…) stay as they are. The mappings of `data/` (term translations, infobox wordings, Wikidata genres) take pull requests like the code.

## Licensing of contributions

By contributing, you agree that your code is published under the [MIT license](LICENSE) and your summaries and translations under [CC BY-SA 4.0](data/LICENSE.md).

## Coding agents

[AGENTS.md](AGENTS.md) holds the project rules for coding agents. With Claude Code, create a local, uncommitted `CLAUDE.md` containing `@AGENTS.md`.
