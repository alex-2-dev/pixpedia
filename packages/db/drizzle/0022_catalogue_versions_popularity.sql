CREATE TABLE "collections" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_collections" (
	"game_id" integer NOT NULL,
	"collection_id" integer NOT NULL,
	CONSTRAINT "game_collections_game_id_collection_id_pk" PRIMARY KEY("game_id","collection_id")
);
--> statement-breakpoint
CREATE TABLE "game_versions" (
	"parent_id" integer NOT NULL,
	"child_id" integer NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "game_versions_parent_id_child_id_kind_pk" PRIMARY KEY("parent_id","child_id","kind"),
	CONSTRAINT "game_versions_kind_check" CHECK ("game_versions"."kind" in ('remake', 'remaster', 'port'))
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "version_parent_id" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "hypes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "pop_visits" real;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "pop_want_to_play" real;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "pop_playing" real;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "pop_played" real;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "popularity_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_collections" ADD CONSTRAINT "game_collections_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_collections" ADD CONSTRAINT "game_collections_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_collections_collection_idx" ON "game_collections" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "game_versions_child_idx" ON "game_versions" USING btree ("child_id");