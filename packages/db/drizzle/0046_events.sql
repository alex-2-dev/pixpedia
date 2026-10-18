CREATE TABLE "event_announcements" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"text" text NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "event_approvals" (
	"event_id" integer NOT NULL,
	"admin_id" integer NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_approvals_event_id_admin_id_pk" PRIMARY KEY("event_id","admin_id")
);
--> statement-breakpoint
CREATE TABLE "event_cards" (
	"id" serial PRIMARY KEY NOT NULL,
	"collection_id" integer NOT NULL,
	"name" text NOT NULL,
	"artwork_ref" text
);
--> statement-breakpoint
CREATE TABLE "event_collections" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"name" text NOT NULL,
	"idx" smallint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_matches" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"phase" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"team_a" text NOT NULL,
	"team_b" text NOT NULL,
	"outsider" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"winner" text,
	"entered_by" integer,
	"confirmed_by" integer,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "event_matches_outsider_check" CHECK ("event_matches"."outsider" is null or "event_matches"."outsider" in ('a', 'b')),
	CONSTRAINT "event_matches_winner_check" CHECK ("event_matches"."winner" is null or "event_matches"."winner" in ('a', 'b')),
	CONSTRAINT "event_matches_status_check" CHECK ("event_matches"."status" in ('scheduled', 'played', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "event_participants" (
	"event_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outsider_coins" integer DEFAULT 0 NOT NULL,
	"contribution" integer DEFAULT 0 NOT NULL,
	"rewarded_at" timestamp with time zone,
	CONSTRAINT "event_participants_event_id_user_id_pk" PRIMARY KEY("event_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "event_predictions" (
	"match_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"pick" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rewarded_at" timestamp with time zone,
	CONSTRAINT "event_predictions_match_id_user_id_pk" PRIMARY KEY("match_id","user_id"),
	CONSTRAINT "event_predictions_pick_check" CHECK ("event_predictions"."pick" in ('a', 'b'))
);
--> statement-breakpoint
CREATE TABLE "user_event_cards" (
	"user_id" integer NOT NULL,
	"event_card_id" integer NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"obtained_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_event_cards_user_id_event_card_id_pk" PRIMARY KEY("user_id","event_card_id")
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "type" text DEFAULT 'thematic' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "status" text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "rewards_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "created_by" integer;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "event_announcements" ADD CONSTRAINT "event_announcements_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_approvals" ADD CONSTRAINT "event_approvals_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_approvals" ADD CONSTRAINT "event_approvals_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_cards" ADD CONSTRAINT "event_cards_collection_id_event_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."event_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_collections" ADD CONSTRAINT "event_collections_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_matches" ADD CONSTRAINT "event_matches_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_matches" ADD CONSTRAINT "event_matches_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_matches" ADD CONSTRAINT "event_matches_confirmed_by_users_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_participants" ADD CONSTRAINT "event_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_predictions" ADD CONSTRAINT "event_predictions_match_id_event_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."event_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_predictions" ADD CONSTRAINT "event_predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_event_cards" ADD CONSTRAINT "user_event_cards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_event_cards" ADD CONSTRAINT "user_event_cards_event_card_id_event_cards_id_fk" FOREIGN KEY ("event_card_id") REFERENCES "public"."event_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_announcements_due_idx" ON "event_announcements" USING btree ("sent_at","at");--> statement-breakpoint
CREATE INDEX "event_matches_event_idx" ON "event_matches" USING btree ("event_id","starts_at");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_type_check" CHECK ("events"."type" in ('esport', 'thematic', 'community'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_status_check" CHECK ("events"."status" in ('draft', 'ready', 'scheduled', 'active', 'results', 'ended'));