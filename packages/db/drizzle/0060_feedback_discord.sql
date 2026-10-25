CREATE TABLE "feedback_attachments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"feedback_id" bigint NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_attachments_size_check" CHECK ("feedback_attachments"."size" <= 5242880)
);
--> statement-breakpoint
ALTER TABLE "feedback" DROP CONSTRAINT "feedback_status_check";--> statement-breakpoint
ALTER TABLE "feedback" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "source" text DEFAULT 'game' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "discord_user_id" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "discord_username" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "discord_thread_id" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "merged_into" bigint;--> statement-breakpoint
ALTER TABLE "feedback_attachments" ADD CONSTRAINT "feedback_attachments_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_attachments_feedback_idx" ON "feedback_attachments" USING btree ("feedback_id");--> statement-breakpoint
CREATE INDEX "feedback_discord_user_idx" ON "feedback" USING btree ("discord_user_id","created_at");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_discord_thread_id_unique" UNIQUE("discord_thread_id");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_source_check" CHECK ("feedback"."source" in ('game', 'discord'));--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_status_check" CHECK ("feedback"."status" in ('new', 'in_progress', 'done', 'rejected', 'duplicate'));