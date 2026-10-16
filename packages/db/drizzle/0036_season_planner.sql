CREATE TABLE "faction_points" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"faction_slug" text NOT NULL,
	"user_id" integer NOT NULL,
	"points" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "season_announcements" (
	"season_id" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "season_announcements_season_id_kind_pk" PRIMARY KEY("season_id","kind"),
	CONSTRAINT "season_announcements_kind_check" CHECK ("season_announcements"."kind" in ('teaser', 'launch', 'end_reminder', 'recap'))
);
--> statement-breakpoint
CREATE TABLE "season_approvals" (
	"season_id" integer NOT NULL,
	"admin_id" integer NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_approvals_season_id_admin_id_pk" PRIMARY KEY("season_id","admin_id")
);
--> statement-breakpoint
CREATE TABLE "season_factions" (
	"season_id" integer NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"emblem" text DEFAULT '' NOT NULL,
	CONSTRAINT "season_factions_season_id_slug_pk" PRIMARY KEY("season_id","slug")
);
--> statement-breakpoint
CREATE TABLE "season_fronts" (
	"season_id" integer NOT NULL,
	"week" integer NOT NULL,
	"faction_slug" text NOT NULL,
	CONSTRAINT "season_fronts_season_id_week_pk" PRIMARY KEY("season_id","week")
);
--> statement-breakpoint
CREATE TABLE "user_factions" (
	"user_id" integer NOT NULL,
	"season_id" integer NOT NULL,
	"faction_slug" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_factions_user_id_season_id_pk" PRIMARY KEY("user_id","season_id")
);
--> statement-breakpoint
ALTER TABLE "ui_themes" DROP CONSTRAINT "ui_themes_season_id_seasons_id_fk";
--> statement-breakpoint
ALTER TABLE "season_cards" ADD COLUMN "faction" text;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "teaser" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "card_design" jsonb;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "simulation" jsonb;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "economy_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "preview_validated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "preview_validated_by" integer;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "requires_beta_reset" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "beta_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "extended_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ui_themes" ADD COLUMN "vars" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "faction_points" ADD CONSTRAINT "faction_points_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faction_points" ADD CONSTRAINT "faction_points_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_announcements" ADD CONSTRAINT "season_announcements_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_approvals" ADD CONSTRAINT "season_approvals_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_approvals" ADD CONSTRAINT "season_approvals_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_factions" ADD CONSTRAINT "season_factions_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_fronts" ADD CONSTRAINT "season_fronts_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_factions" ADD CONSTRAINT "user_factions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_factions" ADD CONSTRAINT "user_factions_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "faction_points_season_idx" ON "faction_points" USING btree ("season_id","faction_slug");--> statement-breakpoint
ALTER TABLE "ui_themes" ADD CONSTRAINT "ui_themes_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "seasons" SET "card_design" = '{"line1":"TESTEUR DE LA","line2":"PREMIÈRE HEURE","terminal":"BETA_ACCESS GRANTED","accent":"#39ff6a"}'::jsonb WHERE "code" = 'S0' AND "card_design" IS NULL;
