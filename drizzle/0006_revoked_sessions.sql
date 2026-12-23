CREATE TABLE "revoked_sessions" (
	"session_hash" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_revoked_sessions_expires_at" ON "revoked_sessions" USING btree ("expires_at");