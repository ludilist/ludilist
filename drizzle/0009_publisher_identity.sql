CREATE TABLE "publisher_names" (
	"slug" text PRIMARY KEY NOT NULL,
	"publisher_id" integer
);
--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "wikidata_id" text;--> statement-breakpoint
ALTER TABLE "publisher_names" ADD CONSTRAINT "publisher_names_publisher_id_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."publishers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "publishers_wikidata_id_idx" ON "publishers" USING btree ("wikidata_id");