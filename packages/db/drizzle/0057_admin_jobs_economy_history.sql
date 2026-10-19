CREATE TABLE "admin_job_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"requested_by" integer,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"output" text
);
--> statement-breakpoint
CREATE TABLE "economy_config_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"season_id" integer,
	"key" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"admin_id" integer,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_job_requests" ADD CONSTRAINT "admin_job_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_job_requests_pending_idx" ON "admin_job_requests" USING btree ("requested_at") WHERE "admin_job_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "economy_config_history_key_idx" ON "economy_config_history" USING btree ("key","created_at" DESC NULLS LAST);