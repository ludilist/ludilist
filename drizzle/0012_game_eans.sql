CREATE TABLE "game_eans" (
	"game_id" integer NOT NULL,
	"ean" text NOT NULL,
	CONSTRAINT "game_eans_game_id_ean_pk" PRIMARY KEY("game_id","ean")
);
--> statement-breakpoint
ALTER TABLE "game_eans" ADD CONSTRAINT "game_eans_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_eans_ean_idx" ON "game_eans" USING btree ("ean");