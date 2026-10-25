CREATE TABLE "preregistrations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"username" text NOT NULL,
	"source" text DEFAULT 'direct' NOT NULL,
	"referral_code" text,
	"consent_at" timestamp with time zone NOT NULL,
	"confirm_token_hash" text,
	"confirmed_at" timestamp with time zone,
	"unsubscribe_token_hash" text NOT NULL,
	"discord_id" text,
	"discord_username" text,
	"invite_code" text,
	"invited_at" timestamp with time zone,
	"user_id" integer,
	"rewarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "preregistrations_email_unique" UNIQUE("email"),
	CONSTRAINT "preregistrations_source_check" CHECK ("preregistrations"."source" in ('direct', 'discord', 'twitch', 'referral'))
);
--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "prereg_id" bigint;--> statement-breakpoint
ALTER TABLE "preregistrations" ADD CONSTRAINT "preregistrations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "preregistrations_username_idx" ON "preregistrations" USING btree (lower("username"));--> statement-breakpoint
CREATE INDEX "preregistrations_discord_idx" ON "preregistrations" USING btree ("discord_id");