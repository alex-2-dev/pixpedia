CREATE TABLE "announcement_tests" (
	"hash" text PRIMARY KEY NOT NULL,
	"tested_by" text NOT NULL,
	"tested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discord_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"fr" text[] NOT NULL,
	"en" text[] NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
