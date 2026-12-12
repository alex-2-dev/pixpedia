ALTER TABLE "shop_offers" DROP CONSTRAINT "shop_offers_kind_check";--> statement-breakpoint
ALTER TABLE "shop_offers" ADD COLUMN "available_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shop_offers" ADD COLUMN "available_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "frame_ref" text;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "background_ref" text;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "card_back_ref" text;--> statement-breakpoint
ALTER TABLE "shop_offers" ADD CONSTRAINT "shop_offers_kind_check" CHECK ("shop_offers"."kind" in ('pix', 'title', 'avatar', 'frame', 'background', 'card_back'));