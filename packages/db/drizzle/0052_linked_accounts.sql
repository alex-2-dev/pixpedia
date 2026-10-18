CREATE TABLE "bot_commands_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"route" text NOT NULL,
	"discord_id" text,
	"status" integer NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_webhooks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "discord_accounts" (
	"discord_id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"dm_season_reminder" boolean DEFAULT false NOT NULL,
	"bot_active_user_id" integer,
	"primary_changed_season_id" integer,
	"primary_changes" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discord_links" (
	"discord_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "discord_links_user_id_pk" PRIMARY KEY("user_id")
);
--> statement-breakpoint
CREATE TABLE "link_cooldowns" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"unlinked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" integer,
	CONSTRAINT "link_cooldowns_provider_check" CHECK ("link_cooldowns"."provider" in ('discord', 'twitch'))
);
--> statement-breakpoint
CREATE TABLE "streamer_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "streamer_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "twitch_links" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"twitch_id" text NOT NULL,
	"username" text NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "banned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ban_reason" text;--> statement-breakpoint
ALTER TABLE "discord_accounts" ADD CONSTRAINT "discord_accounts_bot_active_user_id_users_id_fk" FOREIGN KEY ("bot_active_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discord_links" ADD CONSTRAINT "discord_links_discord_id_discord_accounts_discord_id_fk" FOREIGN KEY ("discord_id") REFERENCES "public"."discord_accounts"("discord_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discord_links" ADD CONSTRAINT "discord_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_cooldowns" ADD CONSTRAINT "link_cooldowns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "streamer_tokens" ADD CONSTRAINT "streamer_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "twitch_links" ADD CONSTRAINT "twitch_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_commands_log_created_idx" ON "bot_commands_log" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "bot_webhooks_pending_idx" ON "bot_webhooks" USING btree ("next_at") WHERE "bot_webhooks"."sent_at" is null;--> statement-breakpoint
CREATE INDEX "discord_links_discord_idx" ON "discord_links" USING btree ("discord_id");--> statement-breakpoint
CREATE UNIQUE INDEX "discord_links_one_primary" ON "discord_links" USING btree ("discord_id") WHERE "discord_links"."is_primary";--> statement-breakpoint
CREATE INDEX "link_cooldowns_user_idx" ON "link_cooldowns" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "link_cooldowns_external_idx" ON "link_cooldowns" USING btree ("provider","external_id");--> statement-breakpoint
CREATE INDEX "twitch_links_twitch_idx" ON "twitch_links" USING btree ("twitch_id");--> statement-breakpoint
-- Reprise des liaisons du lot 5 : chaque Discord devient un groupe d'un compte (principal).
INSERT INTO "discord_accounts" ("discord_id", "username")
  SELECT "provider_user_id", "provider_username" FROM "user_links" WHERE "provider" = 'discord';--> statement-breakpoint
INSERT INTO "discord_links" ("discord_id", "user_id", "linked_at", "is_primary")
  SELECT "provider_user_id", "user_id", "linked_at", true FROM "user_links" WHERE "provider" = 'discord';--> statement-breakpoint
INSERT INTO "twitch_links" ("user_id", "twitch_id", "username", "linked_at")
  SELECT "user_id", "provider_user_id", "provider_username", "linked_at" FROM "user_links" WHERE "provider" = 'twitch';
