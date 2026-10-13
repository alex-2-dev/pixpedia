CREATE TABLE "set_draw_counts" (
	"set_id" integer NOT NULL,
	"rarity" text NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "set_draw_counts_set_id_rarity_pk" PRIMARY KEY("set_id","rarity")
);
--> statement-breakpoint
ALTER TABLE "pack_types" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "pack_types" ADD COLUMN "size" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "set_cards" ADD COLUMN "rarity" text;--> statement-breakpoint
ALTER TABLE "set_cards" ADD COLUMN "draw_idx" integer;--> statement-breakpoint
ALTER TABLE "set_draw_counts" ADD CONSTRAINT "set_draw_counts_set_id_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Reprise : rareté et index de tirage des cartes déjà dans les sets (jeux tirables seulement).
UPDATE "set_cards" sc SET "rarity" = x.rarity, "draw_idx" = x.idx
FROM (
  SELECT sc2.set_id, sc2.card_id, c.rarity,
         CASE WHEN g.is_drawable AND g.status = 'eligible'
              THEN row_number() OVER (PARTITION BY sc2.set_id, c.rarity, (g.is_drawable AND g.status = 'eligible') ORDER BY c.id)
         END AS idx
  FROM "set_cards" sc2 JOIN "cards" c ON c.id = sc2.card_id JOIN "games" g ON g.id = c.game_id
) x
WHERE sc.set_id = x.set_id AND sc.card_id = x.card_id;--> statement-breakpoint
INSERT INTO "set_draw_counts" ("set_id", "rarity", "n")
SELECT set_id, rarity, count(*) FROM "set_cards" WHERE draw_idx IS NOT NULL GROUP BY set_id, rarity;--> statement-breakpoint
-- Les packs de set ne tirent plus dans draw_pool : on libère leurs copies.
DELETE FROM "draw_pool" WHERE pack_type_id IN (SELECT id FROM "pack_types" WHERE filter ? 'set');--> statement-breakpoint
DELETE FROM "draw_pool_counts" WHERE pack_type_id IN (SELECT id FROM "pack_types" WHERE filter ? 'set');--> statement-breakpoint
-- Code stable « type-clé » pour tous les packs de set (seul le pack RPG avait un code à part).
UPDATE "pack_types" SET "code" = 'genre-role-playing-rpg' WHERE "code" = 'genre-rpg';--> statement-breakpoint
UPDATE "pack_types" SET "category" = filter->'set'->>'type' WHERE filter ? 'set';--> statement-breakpoint
CREATE INDEX "set_cards_draw_idx" ON "set_cards" USING btree ("set_id","rarity","draw_idx");