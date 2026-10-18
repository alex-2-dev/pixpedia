CREATE TABLE "referral_grants" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"week" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "referrals" (
	"id" serial PRIMARY KEY NOT NULL,
	"referrer_id" integer NOT NULL,
	"referee_id" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"validated_at" timestamp with time zone,
	"collection_at" timestamp with time zone,
	"packs_owed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "referrals_referee_id_unique" UNIQUE("referee_id"),
	CONSTRAINT "referrals_status_check" CHECK ("referrals"."status" in ('pending', 'validated', 'rejected', 'review'))
);
--> statement-breakpoint
CREATE TABLE "user_devices" (
	"user_id" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_devices_user_id_fingerprint_pk" PRIMARY KEY("user_id","fingerprint")
);
--> statement-breakpoint
CREATE TABLE "welcome_unbinds" (
	"opening_id" bigint PRIMARY KEY NOT NULL,
	"unbound_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_code" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_packs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "welcome_packs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_ip_hash" text;--> statement-breakpoint
ALTER TABLE "referral_grants" ADD CONSTRAINT "referral_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_id_users_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referee_id_users_id_fk" FOREIGN KEY ("referee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "referral_grants_user_week_idx" ON "referral_grants" USING btree ("user_id","week");--> statement-breakpoint
CREATE INDEX "referrals_referrer_idx" ON "referrals" USING btree ("referrer_id");--> statement-breakpoint
CREATE INDEX "user_devices_fp_idx" ON "user_devices" USING btree ("fingerprint");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_referral_code_unique" UNIQUE("referral_code");--> statement-breakpoint
-- Packs de parrainage (lot 8) : « referral » pour le parrain (cartes libres), « welcome » pour
-- le filleul (cartes liées 30 jours). Hors boutique, taux du pack classique, ouverts par /packs/open.
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT x.code, x.name, '{"referral": true}'::jsonb,
  (SELECT jsonb_agg('{"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1}'::jsonb) FROM generate_series(1, 5)),
  '{"holo": 0, "fullart": 0}'::jsonb, false, false
FROM (VALUES ('referral', 'Pack de parrainage'), ('welcome', 'Pack de bienvenue')) AS x(code, name)
WHERE NOT EXISTS (SELECT 1 FROM "pack_types" t WHERE t.code = x.code);
