CREATE TABLE "dm_conversations" (
	"id" serial PRIMARY KEY,
	"profile_a" integer NOT NULL,
	"profile_b" integer NOT NULL,
	"a_read_at" timestamp with time zone,
	"b_read_at" timestamp with time zone,
	"blocked_by" integer,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dm_messages" (
	"id" serial PRIMARY KEY,
	"conversation_id" integer NOT NULL,
	"sender_id" integer NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"image_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "dm_conversations_pair_idx" ON "dm_conversations" ("profile_a","profile_b");--> statement-breakpoint
CREATE INDEX "dm_conversations_b_idx" ON "dm_conversations" ("profile_b");--> statement-breakpoint
CREATE INDEX "dm_messages_conversation_idx" ON "dm_messages" ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "dm_messages_sender_idx" ON "dm_messages" ("sender_id","created_at");--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD CONSTRAINT "dm_conversations_profile_a_social_profiles_id_fkey" FOREIGN KEY ("profile_a") REFERENCES "social_profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dm_conversations" ADD CONSTRAINT "dm_conversations_profile_b_social_profiles_id_fkey" FOREIGN KEY ("profile_b") REFERENCES "social_profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_conversation_id_dm_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "dm_conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_sender_id_social_profiles_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;