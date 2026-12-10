ALTER TABLE "publishers" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "founded" integer;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "dissolved" integer;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "parent_id" integer;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "wikipedia" jsonb;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "logo_url" text;--> statement-breakpoint
ALTER TABLE "publishers" ADD COLUMN "logo_credit" jsonb;--> statement-breakpoint
ALTER TABLE "publishers" ADD CONSTRAINT "publishers_parent_id_publishers_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."publishers"("id") ON DELETE set null ON UPDATE no action;