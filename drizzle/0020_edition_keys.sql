ALTER TABLE "game_editions" ADD COLUMN "edition_key" text;--> statement-breakpoint
UPDATE "game_editions" SET "edition_key" = "ean";--> statement-breakpoint
ALTER TABLE "game_editions" ALTER COLUMN "edition_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "game_editions" DROP CONSTRAINT "game_editions_game_id_ean_pk";--> statement-breakpoint
ALTER TABLE "game_editions" ADD CONSTRAINT "game_editions_game_id_edition_key_pk" PRIMARY KEY("game_id","edition_key");--> statement-breakpoint
ALTER TABLE "game_editions" ALTER COLUMN "ean" DROP NOT NULL;--> statement-breakpoint
UPDATE "source_records" SET "payload" = jsonb_set("payload", '{editions}', (
	SELECT jsonb_agg(CASE WHEN e ? 'editionKey' THEN e ELSE e || jsonb_build_object('editionKey', e->>'ean') END ORDER BY n)
	FROM jsonb_array_elements("payload"->'editions') WITH ORDINALITY AS t(e, n)
)) WHERE jsonb_typeof("payload"->'editions') = 'array' AND jsonb_array_length("payload"->'editions') > 0;
