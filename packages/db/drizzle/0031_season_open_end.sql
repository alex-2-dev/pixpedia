ALTER TABLE "seasons" DROP CONSTRAINT "seasons_dates_check";--> statement-breakpoint
ALTER TABLE "seasons" ALTER COLUMN "play_ends_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ALTER COLUMN "ends_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_dates_check" CHECK (("seasons"."play_ends_at" is null and "seasons"."ends_at" is null) or ("seasons"."starts_at" < "seasons"."play_ends_at" and "seasons"."play_ends_at" <= "seasons"."ends_at"));