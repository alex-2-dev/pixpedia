ALTER TABLE "games" ADD COLUMN "is_known" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "popularity_rank" real;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "edition_parent_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "edition_kind" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "merge_override" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "games_edition_parent_idx" ON "games" USING btree ("edition_parent_id");--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_edition_kind_check" CHECK ("games"."edition_kind" is null or "games"."edition_kind" in ('original', 'remake', 'remaster', 'port'));