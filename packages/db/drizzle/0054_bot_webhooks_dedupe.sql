ALTER TABLE "bot_webhooks" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "bot_webhooks" ADD CONSTRAINT "bot_webhooks_dedupe_key_unique" UNIQUE("dedupe_key");