CREATE TABLE "user_card_display" (
	"user_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	"preferred_copy_id" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_card_display_user_id_game_id_pk" PRIMARY KEY("user_id","game_id")
);
--> statement-breakpoint
ALTER TABLE "user_card_display" ADD CONSTRAINT "user_card_display_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_card_display" ADD CONSTRAINT "user_card_display_preferred_copy_id_user_cards_id_fk" FOREIGN KEY ("preferred_copy_id") REFERENCES "public"."user_cards"("id") ON DELETE cascade ON UPDATE no action;