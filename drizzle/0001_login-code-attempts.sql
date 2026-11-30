ALTER TABLE "email_otps" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_otps" ADD COLUMN "used_at" timestamp;