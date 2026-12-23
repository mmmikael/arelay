ALTER TABLE "agent_api_tokens" ADD COLUMN "muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "attention" text DEFAULT 'info' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "agent_token_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD CONSTRAINT "inbox_sessions_agent_token_id_agent_api_tokens_id_fk" FOREIGN KEY ("agent_token_id") REFERENCES "public"."agent_api_tokens"("id") ON DELETE set null ON UPDATE no action;