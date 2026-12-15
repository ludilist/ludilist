ALTER TABLE "games" ADD COLUMN "series_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_series_id_games_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_series_id_idx" ON "games" USING btree ("series_id");