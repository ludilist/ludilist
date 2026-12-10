ALTER TABLE "game_editions" ADD COLUMN "edition_key" text;--> statement-breakpoint
UPDATE "game_editions" SET "edition_key" = "ean";--> statement-breakpoint
ALTER TABLE "game_editions" ALTER COLUMN "edition_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "game_editions" DROP CONSTRAINT "game_editions_game_id_ean_pk";--> statement-breakpoint
ALTER TABLE "game_editions" ADD CONSTRAINT "game_editions_game_id_edition_key_pk" PRIMARY KEY("game_id","edition_key");--> statement-breakpoint
ALTER TABLE "game_editions" ALTER COLUMN "ean" DROP NOT NULL;
