CREATE TABLE "user_achievements" (
	"user_id" integer NOT NULL,
	"metric" text NOT NULL,
	"tier" smallint NOT NULL,
	"shards" integer DEFAULT 0 NOT NULL,
	"achieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_achievements_user_id_metric_tier_pk" PRIMARY KEY("user_id","metric","tier")
);
--> statement-breakpoint
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;