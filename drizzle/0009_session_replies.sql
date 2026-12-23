CREATE TABLE "session_replies" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"encrypted_reply" jsonb NOT NULL,
	"encrypted_copy" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "encrypted_question" jsonb;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "encrypted_reply_key" jsonb;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD COLUMN "replaces_session_id" uuid;--> statement-breakpoint
ALTER TABLE "session_replies" ADD CONSTRAINT "session_replies_session_id_inbox_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."inbox_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_sessions" ADD CONSTRAINT "inbox_sessions_replaces_session_id_inbox_sessions_id_fk" FOREIGN KEY ("replaces_session_id") REFERENCES "public"."inbox_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_inbox_sessions_replaces" ON "inbox_sessions" USING btree ("replaces_session_id") WHERE "inbox_sessions"."replaces_session_id" IS NOT NULL;