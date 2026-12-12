CREATE TABLE "subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"stripe_subscription_id" text NOT NULL,
	"stripe_customer_id" text,
	"status" text NOT NULL,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"paid_until" timestamp with time zone,
	"price_cents" integer NOT NULL,
	"canceled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id")
);
--> statement-breakpoint
ALTER TABLE "currency_ledger" DROP CONSTRAINT "currency_ledger_octets_reason_check";--> statement-breakpoint
ALTER TABLE "profile_showcase" DROP CONSTRAINT "profile_showcase_slot_check";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "subscription_id" integer;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscriptions_user_idx" ON "subscriptions" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_invoice_unique" ON "payments" USING btree ("invoice_id") WHERE "payments"."invoice_id" is not null;--> statement-breakpoint
ALTER TABLE "currency_ledger" ADD CONSTRAINT "currency_ledger_octets_reason_check" CHECK ("currency_ledger"."currency" <> 'octets' or "currency_ledger"."reason" in ('purchase', 'spend', 'refund', 'dispute', 'dispute_won', 'admin', 'subscription'));--> statement-breakpoint
ALTER TABLE "profile_showcase" ADD CONSTRAINT "profile_showcase_slot_check" CHECK ("profile_showcase"."slot" between 1 and 12);--> statement-breakpoint
-- Pack abonné Pixpedia+ (12/12, `FEATURE_SUBSCRIBER_PACK`) : un par jour pour les abonnés,
-- 8 cartes LIÉES aux taux du pack classique, hors boutique, ouvert par /packs/open.
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT 'subscriber', 'Pack abonné Pixpedia+', '{"subscriber": true}'::jsonb,
  (SELECT jsonb_agg('{"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1}'::jsonb) FROM generate_series(1, 8)),
  '{"holo": 0, "fullart": 0}'::jsonb, true, false
WHERE NOT EXISTS (SELECT 1 FROM "pack_types" t WHERE t.code = 'subscriber');
