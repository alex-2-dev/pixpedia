CREATE TABLE "deck_cards" (
	"deck_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"count" smallint DEFAULT 1 NOT NULL,
	CONSTRAINT "deck_cards_deck_id_card_id_pk" PRIMARY KEY("deck_id","card_id"),
	CONSTRAINT "deck_cards_count_check" CHECK ("deck_cards"."count" between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE "decks" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "duel_ratings" (
	"user_id" integer NOT NULL,
	"season_key" integer DEFAULT 0 NOT NULL,
	"rating" integer DEFAULT 1000 NOT NULL,
	"games" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"draws" integer DEFAULT 0 NOT NULL,
	"peak" integer DEFAULT 1000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "duel_ratings_user_id_season_key_pk" PRIMARY KEY("user_id","season_key")
);
--> statement-breakpoint
CREATE TABLE "duel_turns" (
	"duel_id" bigint NOT NULL,
	"turn" integer NOT NULL,
	"choices" jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "duel_turns_duel_id_turn_pk" PRIMARY KEY("duel_id","turn")
);
--> statement-breakpoint
CREATE TABLE "duels" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"p0" integer NOT NULL,
	"p1" integer,
	"bot" text,
	"decks" jsonb NOT NULL,
	"state" jsonb NOT NULL,
	"pending" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"turn_deadline" timestamp with time zone,
	"seen" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"winner" smallint,
	"reason" text,
	"season_id" integer,
	"rating_delta" jsonb,
	"rewarded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "duels_mode_check" CHECK ("duels"."mode" in ('bot', 'ranked', 'tutorial')),
	CONSTRAINT "duels_status_check" CHECK ("duels"."status" in ('active', 'over'))
);
--> statement-breakpoint
DROP INDEX "user_cards_copy_unique";--> statement-breakpoint
ALTER TABLE "user_cards" ADD COLUMN "combat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "combat_packs" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tutorial_duel_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tutorial_duel_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "deck_cards" ADD CONSTRAINT "deck_cards_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_cards" ADD CONSTRAINT "deck_cards_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_ratings" ADD CONSTRAINT "duel_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_turns" ADD CONSTRAINT "duel_turns_duel_id_duels_id_fk" FOREIGN KEY ("duel_id") REFERENCES "public"."duels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_p0_users_id_fk" FOREIGN KEY ("p0") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_p1_users_id_fk" FOREIGN KEY ("p1") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decks_user_idx" ON "decks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "duel_ratings_board_idx" ON "duel_ratings" USING btree ("season_key","rating" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "duels_p0_idx" ON "duels" USING btree ("p0","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "duels_p1_idx" ON "duels" USING btree ("p1","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "user_cards_copy_unique" ON "user_cards" USING btree ("user_id","card_id","finish","is_bound",coalesce("event_id", 0),"forged",coalesce("season_id", 0),"combat");--> statement-breakpoint
-- Pack de combat (§23.0 ter) : hors boutique, ouvert sur les packs gagnés (tutoriel, victoires).
-- Liaison décidée à l'ouverture (compte de moins de 30 jours : cartes liées), Édition Combat.
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT 'combat', 'Pack de combat', '{"combat": true}'::jsonb,
  (SELECT jsonb_agg('{"starter": 40, "bonus": 30, "combo": 18, "boss": 8.5, "final": 2.8, "hof": 0.7}'::jsonb) FROM generate_series(1, 5)),
  '{"holo": 0, "fullart": 0}'::jsonb, false, false
WHERE NOT EXISTS (SELECT 1 FROM "pack_types" WHERE "code" = 'combat');
