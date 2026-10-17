CREATE TABLE "market_listings" (
	"id" serial PRIMARY KEY NOT NULL,
	"seller_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"finish" text NOT NULL,
	"combat" boolean DEFAULT false NOT NULL,
	"edition_game_id" integer,
	"price" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"buyer_id" integer,
	"sold_at" timestamp with time zone,
	"fee" integer,
	CONSTRAINT "market_listings_status_check" CHECK ("market_listings"."status" in ('active', 'sold', 'cancelled', 'expired')),
	CONSTRAINT "market_listings_price_check" CHECK ("market_listings"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_seller_id_users_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_buyer_id_users_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_listings_active_idx" ON "market_listings" USING btree ("status","card_id","price");--> statement-breakpoint
CREATE INDEX "market_listings_seller_idx" ON "market_listings" USING btree ("seller_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "market_listings_sold_idx" ON "market_listings" USING btree ("card_id","sold_at" DESC NULLS LAST);