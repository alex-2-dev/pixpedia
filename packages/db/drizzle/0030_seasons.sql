CREATE TABLE "pixel_weekly" (
	"user_id" integer NOT NULL,
	"week" date NOT NULL,
	"packs" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pixel_weekly_user_id_week_pk" PRIMARY KEY("user_id","week")
);
--> statement-breakpoint
CREATE TABLE "season_cards" (
	"season_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"number" integer NOT NULL,
	"rarity" text NOT NULL,
	"draw_idx" integer NOT NULL,
	CONSTRAINT "season_cards_season_id_card_id_pk" PRIMARY KEY("season_id","card_id"),
	CONSTRAINT "season_cards_rarity_check" CHECK ("season_cards"."rarity" in ('starter', 'bonus', 'combo', 'boss', 'final', 'hof'))
);
--> statement-breakpoint
CREATE TABLE "season_packs_daily" (
	"user_id" integer NOT NULL,
	"season_id" integer NOT NULL,
	"day" date NOT NULL,
	"opened" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "season_packs_daily_user_id_season_id_day_pk" PRIMARY KEY("user_id","season_id","day")
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"theme_slug" text NOT NULL,
	"theme_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"play_ends_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seasons_code_unique" UNIQUE("code"),
	CONSTRAINT "seasons_status_check" CHECK ("seasons"."status" in ('draft', 'ready', 'scheduled', 'active', 'transition', 'ended')),
	CONSTRAINT "seasons_dates_check" CHECK ("seasons"."starts_at" < "seasons"."play_ends_at" and "seasons"."play_ends_at" <= "seasons"."ends_at")
);
--> statement-breakpoint
CREATE TABLE "user_cosmetics" (
	"user_id" integer NOT NULL,
	"cosmetic_ref" text NOT NULL,
	"kind" text NOT NULL,
	"season_id" integer,
	"obtained_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_cosmetics_user_id_cosmetic_ref_pk" PRIMARY KEY("user_id","cosmetic_ref")
);
--> statement-breakpoint
CREATE TABLE "user_seasons" (
	"user_id" integer NOT NULL,
	"season_id" integer NOT NULL,
	"xp" integer DEFAULT 0 NOT NULL,
	"tier" integer DEFAULT 0 NOT NULL,
	"tokens" integer DEFAULT 0 NOT NULL,
	"pixels" integer DEFAULT 0 NOT NULL,
	"bonus_packs" integer DEFAULT 0 NOT NULL,
	"overflow_packs" integer DEFAULT 0 NOT NULL,
	"packs_since_hof" integer DEFAULT 0 NOT NULL,
	"packs_opened" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_seasons_user_id_season_id_pk" PRIMARY KEY("user_id","season_id"),
	CONSTRAINT "user_seasons_values_check" CHECK ("user_seasons"."xp" >= 0 and "user_seasons"."tokens" >= 0 and "user_seasons"."pixels" >= 0 and "user_seasons"."bonus_packs" >= 0)
);
--> statement-breakpoint
DROP INDEX "user_cards_copy_unique";--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "season_id" integer;--> statement-breakpoint
ALTER TABLE "pixel_weekly" ADD CONSTRAINT "pixel_weekly_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_cards" ADD CONSTRAINT "season_cards_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_cards" ADD CONSTRAINT "season_cards_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_packs_daily" ADD CONSTRAINT "season_packs_daily_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_packs_daily" ADD CONSTRAINT "season_packs_daily_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_cosmetics" ADD CONSTRAINT "user_cosmetics_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_cosmetics" ADD CONSTRAINT "user_cosmetics_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_seasons" ADD CONSTRAINT "user_seasons_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_seasons" ADD CONSTRAINT "user_seasons_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "season_cards_draw_idx" ON "season_cards" USING btree ("season_id","rarity","draw_idx");--> statement-breakpoint
CREATE UNIQUE INDEX "user_cards_copy_unique" ON "user_cards" USING btree ("user_id","card_id","finish","is_bound",coalesce("event_id", 0),"forged",coalesce("season_id", 0));--> statement-breakpoint
ALTER TABLE "user_cards" ADD CONSTRAINT "user_cards_season_check" CHECK ("user_cards"."season_id" is null or "user_cards"."is_bound");