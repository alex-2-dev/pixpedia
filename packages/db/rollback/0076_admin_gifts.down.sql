-- Retour arrière de la migration 0076_admin_gifts (dons de cartes par l'équipe, 12/12/2026).
-- Drizzle n'applique que l'aller : ce script se lance à la main, après une sauvegarde, puis on
-- retire la ligne 0076 de drizzle.__drizzle_migrations (hash de 0076_admin_gifts.sql).
--
-- ATTENTION : les dons de l'équipe (from_user null) sont supprimés avec leurs cartes d'historique ;
-- les exemplaires déjà donnés restent dans les collections des joueurs.
BEGIN;
DELETE FROM gifts WHERE from_user IS NULL;
DROP INDEX IF EXISTS gifts_batch_user_idx;
DROP INDEX IF EXISTS gifts_created_idx;
ALTER TABLE gifts DROP CONSTRAINT IF EXISTS gifts_source_check;
ALTER TABLE gifts DROP CONSTRAINT IF EXISTS gifts_admin_id_users_id_fk;
ALTER TABLE gifts DROP COLUMN IF EXISTS batch;
ALTER TABLE gifts DROP COLUMN IF EXISTS bound;
ALTER TABLE gifts DROP COLUMN IF EXISTS reason;
ALTER TABLE gifts DROP COLUMN IF EXISTS admin_id;
ALTER TABLE gifts ALTER COLUMN from_user SET NOT NULL;
COMMIT;
