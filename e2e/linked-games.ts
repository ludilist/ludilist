import { like } from 'drizzle-orm';
import { openDb } from '../scripts/lib/db';
import { games, gameSlugs, gameTranslations } from '../src/lib/db/schema';

process.env.DATABASE_URL ??= 'postgres://ludilist:ludilist@localhost:5432/ludilist';

/** Invented games for the journeys the seed cannot give: a series of two games, one of which had another address. */
export default async function linkedGames() {
  const { hostname } = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) throw new Error('The journeys write invented games: DATABASE_URL must be a local database');
  const { db, close } = openDb();
  const clean = () => db.delete(games).where(like(games.name, 'Journey Test%'));
  await clean();
  const facts = { minPlayers: 2, maxPlayers: 4 };
  const [series] = await db
    .insert(games)
    .values({ name: 'Journey Test', yearPublished: 2018, ...facts })
    .returning({ id: games.id });
  const boxes = await db
    .insert(games)
    .values([
      { name: 'Journey Test Animals', yearPublished: 2018, seriesId: series!.id, ...facts },
      { name: 'Journey Test Myths', yearPublished: 2019, seriesId: series!.id, ...facts },
    ])
    .returning({ id: games.id });
  const ids = [series!.id, ...boxes.map((b) => b.id)];
  await db
    .insert(gameTranslations)
    .values(
      ['journey-test', 'journey-test-animals', 'journey-test-myths'].flatMap((slug, i) => ['fr', 'en'].map((locale) => ({ gameId: ids[i]!, locale, slug }))),
    );
  await db.insert(gameSlugs).values({ locale: 'fr', slug: 'journey-test-ancien', gameId: ids[2]! });
  return async () => {
    await clean();
    await close();
  };
}
