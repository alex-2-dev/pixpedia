CREATE TABLE "user_card_looks" (
	"user_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_card_looks_user_id_card_id_pk" PRIMARY KEY("user_id","card_id")
);
--> statement-breakpoint
CREATE TABLE "user_edition_unlocks" (
	"user_id" integer NOT NULL,
	"card_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	"unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_edition_unlocks_user_id_card_id_game_id_pk" PRIMARY KEY("user_id","card_id","game_id")
);
--> statement-breakpoint
ALTER TABLE "games" DROP CONSTRAINT "games_edition_kind_check";--> statement-breakpoint
ALTER TABLE "user_card_looks" ADD CONSTRAINT "user_card_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_edition_unlocks" ADD CONSTRAINT "user_edition_unlocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_edition_kind_check" CHECK ("games"."edition_kind" is null or "games"."edition_kind" in ('original', 'remake', 'remaster', 'port', 'version'));--> statement-breakpoint
-- Éditions déjà tirées : débloquées pour « Afficher comme ».
INSERT INTO "user_edition_unlocks" ("user_id", "card_id", "game_id")
SELECT DISTINCT uc.user_id, uc.card_id, uce.game_id
FROM "user_card_editions" uce JOIN "user_cards" uc ON uc.id = uce.user_card_id
ON CONFLICT DO NOTHING;
