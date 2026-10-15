ALTER TABLE "forge_log" ADD COLUMN "idempotency_key" uuid NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "forge_log_idempotency_idx" ON "forge_log" USING btree ("user_id","idempotency_key");