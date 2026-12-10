CREATE TABLE "content_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"locale" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"source_name" text NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_people" (
	"game_id" integer NOT NULL,
	"person_id" integer NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "game_people_game_id_person_id_role_pk" PRIMARY KEY("game_id","person_id","role")
);
--> statement-breakpoint
CREATE TABLE "game_publishers" (
	"game_id" integer NOT NULL,
	"publisher_id" integer NOT NULL,
	CONSTRAINT "game_publishers_game_id_publisher_id_pk" PRIMARY KEY("game_id","publisher_id")
);
--> statement-breakpoint
CREATE TABLE "game_terms" (
	"game_id" integer NOT NULL,
	"term_id" integer NOT NULL,
	CONSTRAINT "game_terms_game_id_term_id_pk" PRIMARY KEY("game_id","term_id")
);
--> statement-breakpoint
CREATE TABLE "game_translations" (
	"game_id" integer NOT NULL,
	"locale" text NOT NULL,
	"title" text,
	"summary" text,
	CONSTRAINT "game_translations_game_id_locale_pk" PRIMARY KEY("game_id","locale")
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"year_published" integer,
	"min_players" integer,
	"max_players" integer,
	"min_playtime" integer,
	"max_playtime" integer,
	"min_age" integer,
	"image_url" text,
	"thumbnail_url" text,
	"bgg_id" integer,
	"bgg_rank" integer,
	"bgg_average" real,
	"bgg_bayes_average" real,
	"bgg_users_rated" integer,
	"bgg_weight" real,
	"bgg_synced_at" timestamp with time zone,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"bgg_id" integer
);
--> statement-breakpoint
CREATE TABLE "publishers" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"bgg_id" integer
);
--> statement-breakpoint
CREATE TABLE "term_translations" (
	"term_id" integer NOT NULL,
	"locale" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "term_translations_term_id_locale_pk" PRIMARY KEY("term_id","locale")
);
--> statement-breakpoint
CREATE TABLE "terms" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"bgg_id" integer
);
--> statement-breakpoint
ALTER TABLE "content_links" ADD CONSTRAINT "content_links_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_people" ADD CONSTRAINT "game_people_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_people" ADD CONSTRAINT "game_people_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_publishers" ADD CONSTRAINT "game_publishers_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_publishers" ADD CONSTRAINT "game_publishers_publisher_id_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."publishers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_terms" ADD CONSTRAINT "game_terms_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_terms" ADD CONSTRAINT "game_terms_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_translations" ADD CONSTRAINT "game_translations_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "term_translations" ADD CONSTRAINT "term_translations_term_id_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."terms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_links_game_locale_idx" ON "content_links" USING btree ("game_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "content_links_url_idx" ON "content_links" USING btree ("game_id","url");--> statement-breakpoint
CREATE UNIQUE INDEX "games_slug_idx" ON "games" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "games_bgg_id_idx" ON "games" USING btree ("bgg_id");--> statement-breakpoint
CREATE INDEX "games_bgg_rank_idx" ON "games" USING btree ("bgg_rank");--> statement-breakpoint
CREATE UNIQUE INDEX "people_slug_idx" ON "people" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "people_bgg_id_idx" ON "people" USING btree ("bgg_id");--> statement-breakpoint
CREATE UNIQUE INDEX "publishers_slug_idx" ON "publishers" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "publishers_bgg_id_idx" ON "publishers" USING btree ("bgg_id");--> statement-breakpoint
CREATE UNIQUE INDEX "terms_kind_slug_idx" ON "terms" USING btree ("kind","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "terms_kind_bgg_id_idx" ON "terms" USING btree ("kind","bgg_id");