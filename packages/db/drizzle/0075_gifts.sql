CREATE TABLE "gift_items" (
	"gift_id" integer NOT NULL,
	"idx" smallint NOT NULL,
	"card_id" integer NOT NULL,
	"finish" text NOT NULL,
	"combat" boolean DEFAULT false NOT NULL,
	CONSTRAINT "gift_items_gift_id_idx_pk" PRIMARY KEY("gift_id","idx")
);
--> statement-breakpoint
CREATE TABLE "gifts" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_user" integer NOT NULL,
	"to_user" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gift_items" ADD CONSTRAINT "gift_items_gift_id_gifts_id_fk" FOREIGN KEY ("gift_id") REFERENCES "public"."gifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_items" ADD CONSTRAINT "gift_items_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_from_user_users_id_fk" FOREIGN KEY ("from_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_to_user_users_id_fk" FOREIGN KEY ("to_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gifts_from_idx" ON "gifts" USING btree ("from_user","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "gifts_to_idx" ON "gifts" USING btree ("to_user","created_at" DESC NULLS LAST);