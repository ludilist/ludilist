DROP INDEX "games_bgg_id_idx";--> statement-breakpoint
DROP INDEX "games_bgg_rank_idx";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_id";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_rank";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_average";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_bayes_average";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_users_rated";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_weight";--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "bgg_synced_at";