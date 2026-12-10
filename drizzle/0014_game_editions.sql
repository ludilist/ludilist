CREATE TABLE "game_editions" (
	"game_id" integer NOT NULL,
	"ean" text NOT NULL,
	"source" text NOT NULL,
	"title" text NOT NULL,
	"publisher" text,
	"languages" text[] DEFAULT '{}' NOT NULL,
	"format" text,
	"released" date,
	"box_height" integer,
	"box_length" integer,
	"box_depth" integer,
	CONSTRAINT "game_editions_game_id_ean_pk" PRIMARY KEY("game_id","ean")
);
--> statement-breakpoint
ALTER TABLE "game_editions" ADD CONSTRAINT "game_editions_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_editions_ean_idx" ON "game_editions" USING btree ("ean");