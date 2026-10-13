-- Before server-side reveal, every opened card was already returned to the client.
UPDATE "pack_openings"
SET "revealed_count" = jsonb_array_length("cards")
WHERE "revealed_count" < jsonb_array_length("cards");
-- Custom SQL migration file, put your code below! --