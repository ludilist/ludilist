ALTER TABLE "game_translations" ADD COLUMN "slug" text;--> statement-breakpoint
-- Existing games keep their single slug in every language open at the time: slugs never change.
INSERT INTO "game_translations" ("game_id", "locale") SELECT "games"."id", "l"."locale" FROM "games" CROSS JOIN (VALUES ('fr'), ('en')) AS "l"("locale") ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "game_translations" SET "slug" = "games"."slug" FROM "games" WHERE "games"."id" = "game_translations"."game_id";--> statement-breakpoint
ALTER TABLE "game_translations" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "game_translations_locale_slug_idx" ON "game_translations" USING btree ("locale","slug");--> statement-breakpoint
DROP INDEX "games_slug_idx";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "slug";
