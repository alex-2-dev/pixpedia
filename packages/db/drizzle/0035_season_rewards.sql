CREATE TABLE "season_awards" (
	"user_id" integer NOT NULL,
	"season_id" integer NOT NULL,
	"rank" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"top_percent" real,
	"holo_number" integer,
	"collection_packs" integer DEFAULT 0 NOT NULL,
	"cosmetics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_at" timestamp with time zone,
	CONSTRAINT "season_awards_user_id_season_id_pk" PRIMARY KEY("user_id","season_id"),
	CONSTRAINT "season_awards_kind_check" CHECK ("season_awards"."kind" in ('top', 'percent', 'finisher'))
);
--> statement-breakpoint
CREATE TABLE "season_tier_claims" (
	"user_id" integer NOT NULL,
	"season_id" integer NOT NULL,
	"tier" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_tier_claims_user_id_season_id_tier_pk" PRIMARY KEY("user_id","season_id","tier")
);
--> statement-breakpoint
CREATE TABLE "ui_themes" (
	"slug" text PRIMARY KEY NOT NULL,
	"season_id" integer,
	"name" text NOT NULL,
	"preview_url" text
);
--> statement-breakpoint
CREATE TABLE "user_ui_themes" (
	"user_id" integer NOT NULL,
	"theme_slug" text NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_ui_themes_user_id_theme_slug_pk" PRIMARY KEY("user_id","theme_slug")
);
--> statement-breakpoint
ALTER TABLE "user_seasons" ADD COLUMN "collection_packs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_seasons" ADD COLUMN "participant_number" integer;--> statement-breakpoint
ALTER TABLE "user_seasons" ADD COLUMN "participated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "sanctioned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "season_awards" ADD CONSTRAINT "season_awards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_awards" ADD CONSTRAINT "season_awards_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_tier_claims" ADD CONSTRAINT "season_tier_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_tier_claims" ADD CONSTRAINT "season_tier_claims_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ui_themes" ADD CONSTRAINT "ui_themes_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ui_themes" ADD CONSTRAINT "user_ui_themes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ui_themes" ADD CONSTRAINT "user_ui_themes_theme_slug_ui_themes_slug_fk" FOREIGN KEY ("theme_slug") REFERENCES "public"."ui_themes"("slug") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Thème d'interface de la saison PRESS START (S0 et S1, §26.3 quater).
INSERT INTO "ui_themes" ("slug", "season_id", "name")
SELECT 'press-start', s.id, 'PRESS START' FROM "seasons" s WHERE s.code = 'S0'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Pack collection (§26.3 bis) : hors boutique, cartes liées, ouvert sur les packs gagnés.
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT 'collection', 'Pack collection', '{"collection": true}'::jsonb, t.odds, '{"holo": 0, "fullart": 0}'::jsonb, true, false
FROM "pack_types" t WHERE t.code = 'standard'
ON CONFLICT ("code") DO NOTHING;
