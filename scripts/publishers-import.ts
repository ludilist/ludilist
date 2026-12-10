/**
 * Completes the publishers known by their Wikidata item with that item's facts: country, founding and closing years,
 * website, group, Wikipedia articles and logo. Creates no publisher.
 *
 * Usage: pnpm import:publishers
 *
 * Calls are sequential with a pause, identified by a User-Agent, and back off when Wikimedia is overloaded.
 * A logo is kept only from Commons, with its author and license, like game images.
 */
import { eq, isNotNull } from 'drizzle-orm';
import { publishers } from '../src/lib/db/schema';
import { countryCode, toPublisherFacts } from '../src/lib/wikidata/parse';
import { openDb } from './lib/db';
import { log } from './lib/log';
import { fetchEntities } from './lib/wikidata-fetch';
import { fetchImages } from './lib/wikimedia-images-fetch';

const { db, close } = openDb();
let updated = 0;
try {
  const rows = await db.select({ id: publishers.id, item: publishers.wikidataId }).from(publishers).where(isNotNull(publishers.wikidataId));
  const rowOf = new Map(rows.map((r) => [r.item!, r.id]));
  const entities = await fetchEntities([...rowOf.keys()]);
  const facts = new Map([...entities.values()].map((e) => [e.id, toPublisherFacts(e)]));

  const countryItems = [...new Set([...facts.values()].flatMap((f) => f.country ?? []))];
  const codes = new Map([...(await fetchEntities(countryItems)).values()].flatMap((e) => (countryCode(e) ? [[e.id, countryCode(e)!]] : [])));
  const logos = await fetchImages([...new Set([...facts.values()].flatMap((f) => f.logoFile ?? []))]);
  log.info({ publishers: rows.length, entities: entities.size, countries: codes.size, logos: logos.size }, 'Publishers looked up');

  for (const [item, f] of facts) {
    const logo = f.logoFile ? logos.get(f.logoFile) : undefined;
    const parentId = f.parent ? (rowOf.get(f.parent) ?? null) : null;
    await db
      .update(publishers)
      .set({
        country: f.country ? (codes.get(f.country) ?? null) : null,
        founded: f.founded,
        dissolved: f.dissolved,
        website: f.website,
        parentId: parentId === rowOf.get(item) ? null : parentId,
        wikipedia: f.wikipedia,
        logoUrl: logo?.imageUrl ?? null,
        logoCredit: logo?.credit ?? null,
      })
      .where(eq(publishers.id, rowOf.get(item)!));
    updated++;
  }
} finally {
  await close();
}
log.info({ updated }, 'Import finished');
