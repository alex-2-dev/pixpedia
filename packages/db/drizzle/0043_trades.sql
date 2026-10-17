CREATE TABLE "trade_items" (
	"trade_id" integer NOT NULL,
	"side" text NOT NULL,
	"idx" smallint NOT NULL,
	"copy_id" bigint,
	"card_id" integer NOT NULL,
	"finish" text NOT NULL,
	"combat" boolean DEFAULT false NOT NULL,
	CONSTRAINT "trade_items_trade_id_side_idx_pk" PRIMARY KEY("trade_id","side","idx"),
	CONSTRAINT "trade_items_side_check" CHECK ("trade_items"."side" in ('give', 'take'))
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_user" integer NOT NULL,
	"to_user" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "trades_status_check" CHECK ("trades"."status" in ('pending', 'accepted', 'declined', 'cancelled', 'expired', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_trade_id_trades_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_copy_id_user_cards_id_fk" FOREIGN KEY ("copy_id") REFERENCES "public"."user_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_items" ADD CONSTRAINT "trade_items_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_from_user_users_id_fk" FOREIGN KEY ("from_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_to_user_users_id_fk" FOREIGN KEY ("to_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trades_from_idx" ON "trades" USING btree ("from_user","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "trades_to_idx" ON "trades" USING btree ("to_user","created_at" DESC NULLS LAST);