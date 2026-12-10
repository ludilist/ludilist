CREATE TABLE "game_identifiers" (
	"game_id" integer NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	CONSTRAINT "game_identifiers_source_external_id_pk" PRIMARY KEY("source","external_id")
);
--> statement-breakpoint
CREATE TABLE "game_ratings" (
	"game_id" integer NOT NULL,
	"source" text NOT NULL,
	"rank" integer,
	"average" real,
	"bayes_average" real,
	"users_rated" integer,
	"weight" real,
	CONSTRAINT "game_ratings_game_id_source_pk" PRIMARY KEY("game_id","source")
);
--> statement-breakpoint
CREATE TABLE "source_records" (
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_records_source_external_id_pk" PRIMARY KEY("source","external_id")
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "provenance" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "game_identifiers" ADD CONSTRAINT "game_identifiers_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_ratings" ADD CONSTRAINT "game_ratings_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_identifiers_game_idx" ON "game_identifiers" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "game_ratings_source_rank_idx" ON "game_ratings" USING btree ("source","rank");--> statement-breakpoint
-- Existing games keep their BGG id and rating; their source records are written by the next import or seed.
INSERT INTO "game_identifiers" ("game_id", "source", "external_id") SELECT "id", 'bgg', "bgg_id"::text FROM "games" WHERE "bgg_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "game_ratings" ("game_id", "source", "rank", "average", "bayes_average", "users_rated", "weight") SELECT "id", 'bgg', "bgg_rank", "bgg_average", "bgg_bayes_average", "bgg_users_rated", "bgg_weight" FROM "games" WHERE COALESCE("bgg_rank", "bgg_average", "bgg_bayes_average", "bgg_users_rated", "bgg_weight") IS NOT NULL;
