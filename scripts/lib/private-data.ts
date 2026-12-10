import { join } from 'node:path';

/**
 * Folder of the data kept out of this public repository: Ludilist's own summaries and checked facts
 * (`ludilist-games.json`).
 * Set with PRIVATE_DATA_DIR; by default `../data`, the private repository's `data/` when this repository is cloned
 * inside it as `app/`. A clone of this repository alone has none, and the steps that read it skip it.
 */
export const PRIVATE_DATA_DIR = process.env.PRIVATE_DATA_DIR || '../data';

export const privateDataPath = (...parts: string[]) => join(PRIVATE_DATA_DIR, ...parts);
