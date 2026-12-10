ALTER TABLE "games" ADD COLUMN "base_game_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_base_game_id_games_id_fk" FOREIGN KEY ("base_game_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_base_game_id_idx" ON "games" USING btree ("base_game_id");