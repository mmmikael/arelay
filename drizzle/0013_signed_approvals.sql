CREATE TABLE "approval_uses" (
	"approval_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"session_id" uuid NOT NULL,
	"encrypted_details" jsonb NOT NULL,
	"used_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_uses_approval_id_hash_pk" PRIMARY KEY("approval_id","hash")
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"nonce" text NOT NULL,
	"hashes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"signed_at" timestamp with time zone,
	"credential_id" text,
	"public_key" "bytea",
	"authenticator_data" text,
	"client_data_json" text,
	"signature" text
);
--> statement-breakpoint
ALTER TABLE "approval_settings" ADD COLUMN "sign_emails" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_uses" ADD CONSTRAINT "approval_uses_approval_id_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approvals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_uses" ADD CONSTRAINT "approval_uses_session_id_inbox_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."inbox_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_approval_uses_session" ON "approval_uses" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_approvals_user" ON "approvals" USING btree ("user_id");