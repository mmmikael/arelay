ALTER TABLE "notification_preferences" ADD COLUMN "product_updates" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- People with an account today keep hearing about the product until they say no. Later accounts choose at sign-up.
INSERT INTO "notification_preferences" ("user_id", "product_updates")
SELECT "id", true FROM "users"
ON CONFLICT ("user_id") DO UPDATE SET "product_updates" = true;
