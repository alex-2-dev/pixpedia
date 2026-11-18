CREATE TABLE "payment_attempts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"bundle_code" text,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"bundle_code" text NOT NULL,
	"cents" integer NOT NULL,
	"octets" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stripe_session_id" text,
	"stripe_payment_intent_id" text,
	"stripe_charge_id" text,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"revoked_octets" integer DEFAULT 0 NOT NULL,
	"withdrawal_waiver_at" timestamp with time zone NOT NULL,
	"parental_consent_at" timestamp with time zone,
	"minor" boolean DEFAULT false NOT NULL,
	"receipt_url" text,
	"invoice_id" text,
	"invoice_number" text,
	"invoice_url" text,
	"invoice_pdf" text,
	"billing_country" char(2),
	"card_country" char(2),
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_stripe_session_id_unique" UNIQUE("stripe_session_id"),
	CONSTRAINT "payments_status_check" CHECK ("payments"."status" in ('pending', 'paid', 'failed', 'refunded', 'partially_refunded', 'disputed', 'refused_country', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "shop_offers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"name" text NOT NULL,
	"price_octets" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_offers_code_unique" UNIQUE("code"),
	CONSTRAINT "shop_offers_kind_check" CHECK ("shop_offers"."kind" in ('pix', 'title')),
	CONSTRAINT "shop_offers_price_check" CHECK ("shop_offers"."price_octets" > 0)
);
--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "currency_ledger" DROP CONSTRAINT "currency_ledger_currency_check";--> statement-breakpoint
ALTER TABLE "currency_ledger" ADD COLUMN "external_ref" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "octets" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "birth_month" date;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "parental_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "payments_blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "payments_blocked_reason" text;--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_attempts_created_idx" ON "payment_attempts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "payments_user_idx" ON "payments" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "payments_paid_idx" ON "payments" USING btree ("paid_at");--> statement-breakpoint
ALTER TABLE "currency_ledger" ADD CONSTRAINT "currency_ledger_octets_reason_check" CHECK ("currency_ledger"."currency" <> 'octets' or "currency_ledger"."reason" in ('purchase', 'spend', 'refund', 'dispute', 'dispute_won', 'admin'));--> statement-breakpoint
ALTER TABLE "currency_ledger" ADD CONSTRAINT "currency_ledger_currency_check" CHECK ("currency_ledger"."currency" in ('shards', 'bound_shards', 'coins', 'octets'));