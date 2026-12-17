CREATE TABLE "accounts" (
	"id" serial PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"is_creator" boolean DEFAULT false NOT NULL,
	"social_profile_id" integer,
	"social_handle" text,
	"social_token" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hidden_media" (
	"id" serial PRIMARY KEY,
	"target" text NOT NULL,
	"post_id" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"hidden_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" serial PRIMARY KEY,
	"token_hash" text NOT NULL UNIQUE,
	"account_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" serial PRIMARY KEY,
	"account_id" integer NOT NULL,
	"kind" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"email_confirmed" boolean DEFAULT false NOT NULL,
	"payment_method" text DEFAULT 'pix' NOT NULL,
	"payment_reference" text DEFAULT '' NOT NULL,
	"amount_cents" integer DEFAULT 1990 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"admin_note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "hidden_media_target_post_idx" ON "hidden_media" ("target","post_id");--> statement-breakpoint
CREATE INDEX "verifications_account_idx" ON "verifications" ("account_id");--> statement-breakpoint
CREATE INDEX "verifications_status_idx" ON "verifications" ("status");--> statement-breakpoint
ALTER TABLE "hidden_media" ADD CONSTRAINT "hidden_media_hidden_by_accounts_id_fkey" FOREIGN KEY ("hidden_by") REFERENCES "accounts"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "verifications" ADD CONSTRAINT "verifications_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;