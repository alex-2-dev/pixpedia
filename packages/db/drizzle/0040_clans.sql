CREATE TABLE "clan_chests" (
	"clan_id" integer NOT NULL,
	"week" text NOT NULL,
	"user_id" integer NOT NULL,
	"contents" jsonb NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clan_chests_week_user_id_pk" PRIMARY KEY("week","user_id")
);
--> statement-breakpoint
CREATE TABLE "clan_contributions" (
	"clan_id" integer NOT NULL,
	"week" text NOT NULL,
	"user_id" integer NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "clan_contributions_clan_id_week_user_id_pk" PRIMARY KEY("clan_id","week","user_id")
);
--> statement-breakpoint
CREATE TABLE "clan_cooldowns" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clan_members" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"clan_id" integer NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clan_members_role_check" CHECK ("clan_members"."role" in ('leader', 'officer', 'member'))
);
--> statement-breakpoint
CREATE TABLE "clan_objectives" (
	"clan_id" integer NOT NULL,
	"week" text NOT NULL,
	"idx" smallint NOT NULL,
	"type" text NOT NULL,
	"target" integer NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "clan_objectives_clan_id_week_idx_pk" PRIMARY KEY("clan_id","week","idx")
);
--> statement-breakpoint
CREATE TABLE "clan_requests" (
	"clan_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"kind" text NOT NULL,
	"invited_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clan_requests_clan_id_user_id_pk" PRIMARY KEY("clan_id","user_id"),
	CONSTRAINT "clan_requests_kind_check" CHECK ("clan_requests"."kind" in ('request', 'invite'))
);
--> statement-breakpoint
CREATE TABLE "clans" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tag" text NOT NULL,
	"emblem" text NOT NULL,
	"emblem_color" text NOT NULL,
	"motto" text NOT NULL,
	"recruit" text DEFAULT 'open' NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clans_recruit_check" CHECK ("clans"."recruit" in ('open', 'request', 'invite'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "clan_packs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_active_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clan_chests" ADD CONSTRAINT "clan_chests_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_chests" ADD CONSTRAINT "clan_chests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_contributions" ADD CONSTRAINT "clan_contributions_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_contributions" ADD CONSTRAINT "clan_contributions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_cooldowns" ADD CONSTRAINT "clan_cooldowns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_members" ADD CONSTRAINT "clan_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_members" ADD CONSTRAINT "clan_members_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_objectives" ADD CONSTRAINT "clan_objectives_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_requests" ADD CONSTRAINT "clan_requests_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_requests" ADD CONSTRAINT "clan_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clan_requests" ADD CONSTRAINT "clan_requests_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clans" ADD CONSTRAINT "clans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clan_members_clan_idx" ON "clan_members" USING btree ("clan_id");--> statement-breakpoint
CREATE INDEX "clan_requests_user_idx" ON "clan_requests" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clans_name_unique" ON "clans" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "clans_tag_unique" ON "clans" USING btree (upper("tag"));--> statement-breakpoint
-- Pack de clan (§25.6) : gagné dans le coffre, hors boutique, cartes toujours liées (JONUM).
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT 'clan', 'Pack de clan', '{"clan": true}'::jsonb,
  (SELECT jsonb_agg('{"starter": 45, "bonus": 30, "combo": 16, "boss": 6.5, "final": 2, "hof": 0.5}'::jsonb) FROM generate_series(1, 5)),
  '{"holo": 0, "fullart": 0}'::jsonb, true, false
WHERE NOT EXISTS (SELECT 1 FROM "pack_types" WHERE "code" = 'clan');
