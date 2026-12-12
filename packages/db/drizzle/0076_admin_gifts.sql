ALTER TABLE "gifts" ALTER COLUMN "from_user" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "admin_id" integer;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "bound" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "batch" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gifts_created_idx" ON "gifts" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "gifts_batch_user_idx" ON "gifts" USING btree ("batch","to_user") WHERE "gifts"."batch" is not null;--> statement-breakpoint
ALTER TABLE "gifts" ADD CONSTRAINT "gifts_source_check" CHECK ("gifts"."from_user" is not null or ("gifts"."reason" is not null and length(trim("gifts"."reason")) >= 3));