CREATE TABLE "pack_draw_log" (
	"opening_id" bigint PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"pack_type_id" integer NOT NULL,
	"category" text NOT NULL,
	"odds" jsonb NOT NULL,
	"odds_version" text NOT NULL,
	"pool" jsonb,
	"result" jsonb NOT NULL,
	"expected" jsonb NOT NULL,
	"pity_before" integer,
	"pity_after" integer,
	"rule" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pack_draw_log" ADD CONSTRAINT "pack_draw_log_opening_id_pack_openings_id_fk" FOREIGN KEY ("opening_id") REFERENCES "public"."pack_openings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pack_draw_log" ADD CONSTRAINT "pack_draw_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pack_draw_log" ADD CONSTRAINT "pack_draw_log_pack_type_id_pack_types_id_fk" FOREIGN KEY ("pack_type_id") REFERENCES "public"."pack_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pack_draw_log_created_idx" ON "pack_draw_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "pack_draw_log_user_idx" ON "pack_draw_log" USING btree ("user_id","created_at");