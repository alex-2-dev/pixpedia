CREATE TABLE "user_card_editions" (
	"user_card_id" bigint NOT NULL,
	"game_id" integer NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "user_card_editions_user_card_id_game_id_pk" PRIMARY KEY("user_card_id","game_id"),
	CONSTRAINT "user_card_editions_quantity_check" CHECK ("user_card_editions"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "user_card_editions" ADD CONSTRAINT "user_card_editions_user_card_id_user_cards_id_fk" FOREIGN KEY ("user_card_id") REFERENCES "public"."user_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Quand le nombre d'exemplaires baisse, les éditions suivent : on retire d'abord les originaux
-- (quantity - somme des éditions), puis l'édition la plus nombreuse, une à une.
CREATE FUNCTION trim_user_card_editions() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  excess integer;
  victim record;
BEGIN
  SELECT coalesce(sum(quantity), 0) - NEW.quantity INTO excess
  FROM user_card_editions WHERE user_card_id = NEW.id;
  WHILE excess > 0 LOOP
    SELECT game_id, quantity INTO victim FROM user_card_editions
    WHERE user_card_id = NEW.id ORDER BY quantity DESC, game_id LIMIT 1;
    IF victim.quantity <= excess THEN
      DELETE FROM user_card_editions WHERE user_card_id = NEW.id AND game_id = victim.game_id;
      excess := excess - victim.quantity;
    ELSE
      UPDATE user_card_editions SET quantity = quantity - excess
      WHERE user_card_id = NEW.id AND game_id = victim.game_id;
      excess := 0;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER user_cards_trim_editions AFTER UPDATE OF quantity ON user_cards
FOR EACH ROW WHEN (NEW.quantity < OLD.quantity) EXECUTE FUNCTION trim_user_card_editions();
