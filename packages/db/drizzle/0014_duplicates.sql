CREATE TABLE "recycle_requests" (
	"user_id" integer NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recycle_requests_user_id_idempotency_key_pk" PRIMARY KEY("user_id","idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "currency_ledger" DROP CONSTRAINT "currency_ledger_currency_check";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_currencies_check";--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "for_trade" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "locked_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "bound_shards" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "auto_recycle_starter" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recycle_requests" ADD CONSTRAINT "recycle_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "currency_ledger" ADD CONSTRAINT "currency_ledger_currency_check" CHECK ("currency_ledger"."currency" in ('shards', 'bound_shards', 'coins'));--> statement-breakpoint
ALTER TABLE "user_cards" ADD CONSTRAINT "user_cards_reserved_check" CHECK ("user_cards"."for_trade" >= 0 and "user_cards"."locked_quantity" >= 0 and "user_cards"."for_trade" + "user_cards"."locked_quantity" < "user_cards"."quantity");--> statement-breakpoint
ALTER TABLE "user_cards" ADD CONSTRAINT "user_cards_trade_check" CHECK (("user_cards"."for_trade" = 0 and "user_cards"."locked_quantity" = 0) or (not "user_cards"."is_bound" and "user_cards"."finish" <> 'arena'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_currencies_check" CHECK ("users"."shards" >= 0 and "users"."coins" >= 0 and "users"."bound_shards" >= 0);