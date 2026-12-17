CREATE TABLE "social_comments" (
	"id" serial PRIMARY KEY,
	"post_id" integer NOT NULL,
	"profile_id" integer NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "media_type" text DEFAULT 'image' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "views" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "shares" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "social_comments_post_idx" ON "social_comments" ("post_id","created_at");--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_post_id_social_posts_id_fkey" FOREIGN KEY ("post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_profile_id_social_profiles_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;