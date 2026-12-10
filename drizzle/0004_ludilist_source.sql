ALTER TABLE "games" DROP COLUMN "is_sample";--> statement-breakpoint
-- The hand-typed sample data became Ludilist's checked data: same records, renamed source. `pnpm db:seed` then refreshes them.
UPDATE "source_records" SET "source" = 'ludilist', "payload" = jsonb_set("payload", '{source}', '"ludilist"') WHERE "source" = 'sample';--> statement-breakpoint
UPDATE "game_identifiers" SET "source" = 'ludilist' WHERE "source" = 'sample';
