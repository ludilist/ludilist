ALTER TABLE "games" ADD COLUMN "changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "merge_hash" text;--> statement-breakpoint
-- Existing games: their last change is not known better than their last merge.
UPDATE "games" SET "changed_at" = "updated_at";
