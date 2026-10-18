CREATE TABLE "game_translations" (
	"game_id" integer NOT NULL,
	"lang" text NOT NULL,
	"summary" text NOT NULL,
	"source" text NOT NULL,
	"source_hash" text NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"translated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_translations_game_id_lang_pk" PRIMARY KEY("game_id","lang"),
	CONSTRAINT "game_translations_source_check" CHECK ("game_translations"."source" in ('libretranslate', 'deepl', 'claude', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "game_translations" ADD CONSTRAINT "game_translations_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;