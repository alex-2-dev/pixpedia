CREATE TABLE "duel_challenges" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_user" integer NOT NULL,
	"to_user" integer NOT NULL,
	"from_deck_id" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"duel_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "duel_challenges_status_check" CHECK ("duel_challenges"."status" in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
	CONSTRAINT "duel_challenges_self_check" CHECK ("duel_challenges"."from_user" <> "duel_challenges"."to_user")
);
--> statement-breakpoint
ALTER TABLE "duels" DROP CONSTRAINT "duels_mode_check";--> statement-breakpoint
ALTER TABLE "duel_challenges" ADD CONSTRAINT "duel_challenges_from_user_users_id_fk" FOREIGN KEY ("from_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_challenges" ADD CONSTRAINT "duel_challenges_to_user_users_id_fk" FOREIGN KEY ("to_user") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_challenges" ADD CONSTRAINT "duel_challenges_from_deck_id_decks_id_fk" FOREIGN KEY ("from_deck_id") REFERENCES "public"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duel_challenges" ADD CONSTRAINT "duel_challenges_duel_id_duels_id_fk" FOREIGN KEY ("duel_id") REFERENCES "public"."duels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "duel_challenges_to_idx" ON "duel_challenges" USING btree ("to_user","status");--> statement-breakpoint
CREATE INDEX "duel_challenges_from_idx" ON "duel_challenges" USING btree ("from_user","status");--> statement-breakpoint
ALTER TABLE "duels" ADD CONSTRAINT "duels_mode_check" CHECK ("duels"."mode" in ('bot', 'ranked', 'tutorial', 'friendly'));