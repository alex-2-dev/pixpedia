-- 6 familles du duel (spec §23.0, décision du 15/10/2026). Conversion provisoire des anciennes
-- valeurs ; le calcul de série suivant recalcule la famille de chaque carte depuis ses genres.
ALTER TABLE "cards" DROP CONSTRAINT "cards_family_check";--> statement-breakpoint
UPDATE "cards" SET "family" = CASE "family" WHEN 'vitesse' THEN 'course' WHEN 'aventure' THEN 'rpg' ELSE "family" END
WHERE "family" IN ('vitesse', 'aventure');--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_family_check" CHECK ("cards"."family" in ('action', 'strategie', 'reflexion', 'tir', 'course', 'rpg'));
