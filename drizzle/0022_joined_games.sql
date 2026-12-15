CREATE TABLE "game_slugs" (
	"locale" text NOT NULL,
	"slug" text NOT NULL,
	"game_id" integer NOT NULL,
	CONSTRAINT "game_slugs_locale_slug_pk" PRIMARY KEY("locale","slug")
);
--> statement-breakpoint
ALTER TABLE "game_identifiers" ADD COLUMN "joined" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_slugs" ADD CONSTRAINT "game_slugs_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_slugs_game_idx" ON "game_slugs" USING btree ("game_id");