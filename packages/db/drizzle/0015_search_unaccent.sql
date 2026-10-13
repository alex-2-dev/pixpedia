-- Recherche tolérante (sans accents ni casse) : catalogue, sets, Codex.
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
-- unaccent n'est pas IMMUTABLE : enveloppe à dictionnaire fixe, utilisable dans un index.
CREATE OR REPLACE FUNCTION px_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS games_name_unaccent_trgm_idx ON games USING gin (px_unaccent(lower(name)) gin_trgm_ops);
