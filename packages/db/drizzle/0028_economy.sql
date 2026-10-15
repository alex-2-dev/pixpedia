CREATE TABLE "daily_logins" (
	"user_id" integer NOT NULL,
	"day" date NOT NULL,
	"shards" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_logins_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
CREATE TABLE "forge_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"rarity" text NOT NULL,
	"season_key" text NOT NULL,
	"cost" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recycle_weekly" (
	"user_id" integer NOT NULL,
	"week" date NOT NULL,
	"earned" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "recycle_weekly_user_id_week_pk" PRIMARY KEY("user_id","week")
);
--> statement-breakpoint
CREATE TABLE "shop_weekly" (
	"user_id" integer NOT NULL,
	"week" date NOT NULL,
	"packs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "shop_weekly_user_id_week_pk" PRIMARY KEY("user_id","week")
);
--> statement-breakpoint
CREATE TABLE "user_missions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"period" text NOT NULL,
	"period_key" date NOT NULL,
	"slot" smallint NOT NULL,
	"code" text NOT NULL,
	"target" integer NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"reward_shards" integer NOT NULL,
	"rerolled" boolean DEFAULT false NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "user_missions_period_check" CHECK ("user_missions"."period" in ('day', 'week', 'discovery'))
);
--> statement-breakpoint
CREATE TABLE "user_rewards" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"kind" text NOT NULL,
	"amount" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wishlist" (
	"user_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wishlist_user_id_card_id_pk" PRIMARY KEY("user_id","card_id")
);
--> statement-breakpoint
DROP INDEX "user_cards_copy_unique";--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "forged" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "favorite_franchise_id" integer;--> statement-breakpoint
ALTER TABLE "daily_logins" ADD CONSTRAINT "daily_logins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_log" ADD CONSTRAINT "forge_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_log" ADD CONSTRAINT "forge_log_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recycle_weekly" ADD CONSTRAINT "recycle_weekly_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_weekly" ADD CONSTRAINT "shop_weekly_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_missions" ADD CONSTRAINT "user_missions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_rewards" ADD CONSTRAINT "user_rewards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wishlist" ADD CONSTRAINT "wishlist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wishlist" ADD CONSTRAINT "wishlist_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "forge_log_user_season_idx" ON "forge_log" USING btree ("user_id","season_key");--> statement-breakpoint
CREATE UNIQUE INDEX "user_missions_slot_idx" ON "user_missions" USING btree ("user_id","period","period_key","slot");--> statement-breakpoint
CREATE UNIQUE INDEX "user_rewards_reason_idx" ON "user_rewards" USING btree ("user_id","reason");--> statement-breakpoint
CREATE UNIQUE INDEX "user_cards_copy_unique" ON "user_cards" USING btree ("user_id","card_id","finish","is_bound",coalesce("event_id", 0),"forged");--> statement-breakpoint
ALTER TABLE "user_cards" ADD CONSTRAINT "user_cards_forged_check" CHECK (not "user_cards"."forged" or ("user_cards"."is_bound" and "user_cards"."finish" = 'normal'));