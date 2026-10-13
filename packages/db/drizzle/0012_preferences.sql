ALTER TABLE "users" ADD COLUMN "preferences" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Reprend les filtres du Codex dans preferences.lists.codex (rareté, famille et finition deviennent des listes).
UPDATE "users" SET "preferences" = jsonb_build_object('lists', jsonb_build_object('codex', jsonb_strip_nulls(jsonb_build_object(
  'sort', "collection_filters"->'sort',
  'search', "collection_filters"->'search',
  'rarity', CASE WHEN "collection_filters" ? 'rarity' THEN jsonb_build_array("collection_filters"->'rarity') END,
  'family', CASE WHEN "collection_filters" ? 'family' THEN jsonb_build_array("collection_filters"->'family') END,
  'finish', CASE WHEN "collection_filters" ? 'finish' THEN jsonb_build_array("collection_filters"->'finish') END
))));
