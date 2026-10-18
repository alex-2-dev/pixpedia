-- Pack thématique des événements (lot 7) : hors boutique, ouvert par /events/:code/pack.
-- Taux et liaison décidés à l'ouverture (dernière carte en Édition Arène liée).
INSERT INTO "pack_types" ("code", "name", "filter", "odds", "finish_odds", "binds_cards", "is_active")
SELECT 'event', 'Pack d''événement', '{"event": true}'::jsonb,
  (SELECT jsonb_agg('{"starter": 55, "bonus": 28, "combo": 12, "boss": 4, "final": 0.9, "hof": 0.1}'::jsonb) FROM generate_series(1, 5)),
  '{"holo": 0, "fullart": 0}'::jsonb, false, false
WHERE NOT EXISTS (SELECT 1 FROM "pack_types" WHERE "code" = 'event');
