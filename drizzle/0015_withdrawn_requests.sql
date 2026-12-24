ALTER TABLE "inbox_sessions" ADD COLUMN "withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "encrypted_withdraw_reason" jsonb;