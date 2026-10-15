-- Lot 1 (spec §5.4 v1.10, §26.5) : le pack de base passe à des taux par carte, les mêmes pour
-- les 5 cartes : Starter 55 %, Bonus 28 %, Combo 12 %, Boss 4 %, Boss final 0,9 %, Hall of Fame
-- 0,1 %. Les packs de la boutique suivent les mêmes taux. La garantie Boss (10 packs) reste.
UPDATE "pack_types"
SET "odds" = '[
  {"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1},
  {"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1},
  {"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1},
  {"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1},
  {"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1}
]'::jsonb
WHERE "code" = 'standard' OR "filter" ? 'set';
--> statement-breakpoint
INSERT INTO "moderation_log" ("admin_id", "action", "details")
VALUES (NULL, 'odds', '{"reason": "Lot 1 : taux par carte du pack de base (55 / 28 / 12 / 4 / 0,9 / 0,1)"}'::jsonb);
