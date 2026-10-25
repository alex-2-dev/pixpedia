CREATE TABLE "pix_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"slot" text NOT NULL,
	"name" text NOT NULL,
	"grid" text[] DEFAULT '{}'::text[] NOT NULL,
	"effect" text,
	"source" text NOT NULL,
	"season_id" integer,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pix_items_code_unique" UNIQUE("code"),
	CONSTRAINT "pix_items_slot_check" CHECK ("pix_items"."slot" in ('head', 'face', 'body', 'hand', 'aura', 'mood'))
);
--> statement-breakpoint
CREATE TABLE "user_pix" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"head" integer,
	"face" integer,
	"body" integer,
	"hand" integer,
	"aura" integer,
	"profile_mood" text DEFAULT 'neutral' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_pix_items" (
	"user_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"obtained_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_pix_items_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_head_pix_items_id_fk" FOREIGN KEY ("head") REFERENCES "public"."pix_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_face_pix_items_id_fk" FOREIGN KEY ("face") REFERENCES "public"."pix_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_body_pix_items_id_fk" FOREIGN KEY ("body") REFERENCES "public"."pix_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_hand_pix_items_id_fk" FOREIGN KEY ("hand") REFERENCES "public"."pix_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix" ADD CONSTRAINT "user_pix_aura_pix_items_id_fk" FOREIGN KEY ("aura") REFERENCES "public"."pix_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix_items" ADD CONSTRAINT "user_pix_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_pix_items" ADD CONSTRAINT "user_pix_items_item_id_pix_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."pix_items"("id") ON DELETE cascade ON UPDATE no action;