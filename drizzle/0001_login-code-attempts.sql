ALTER TABLE "email_otps" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_otps" ADD COLUMN "used_at" timestamp;--> statement-breakpoint
CREATE INDEX "email_otps_email_created_idx" ON "email_otps" USING btree ("email","created_at" DESC NULLS LAST);