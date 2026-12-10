ALTER TABLE "people" ADD COLUMN "wikidata_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "people_wikidata_id_idx" ON "people" USING btree ("wikidata_id");