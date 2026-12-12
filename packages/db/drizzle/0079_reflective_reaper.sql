DROP INDEX "user_cards_copy_unique";--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "vip" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_cards_copy_unique" ON "user_cards" USING btree ("user_id","card_id","finish","is_bound",coalesce("event_id", 0),"forged",coalesce("season_id", 0),"combat","vip");--> statement-breakpoint
ALTER TABLE "user_cards" ADD CONSTRAINT "user_cards_vip_check" CHECK (not "user_cards"."vip" or "user_cards"."is_bound");