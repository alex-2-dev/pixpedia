CREATE TABLE "user_quests" (
	"user_id" integer NOT NULL,
	"season_id" integer DEFAULT 0 NOT NULL,
	"code" text NOT NULL,
	"account_xp" integer DEFAULT 0 NOT NULL,
	"pass_xp" integer DEFAULT 0 NOT NULL,
	"tokens" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_quests_user_id_season_id_code_pk" PRIMARY KEY("user_id","season_id","code")
);
--> statement-breakpoint
ALTER TABLE "discord_links" ADD COLUMN "profile_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "account_xp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_quests" ADD CONSTRAINT "user_quests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;