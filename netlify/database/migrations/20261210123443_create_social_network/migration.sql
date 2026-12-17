CREATE TABLE "social_follows" (
	"follower_id" integer,
	"following_id" integer,
	CONSTRAINT "social_follows_pkey" PRIMARY KEY("follower_id","following_id")
);
--> statement-breakpoint
CREATE TABLE "social_likes" (
	"post_id" integer,
	"profile_id" integer,
	CONSTRAINT "social_likes_pkey" PRIMARY KEY("post_id","profile_id")
);
--> statement-breakpoint
CREATE TABLE "social_posts" (
	"id" serial PRIMARY KEY,
	"profile_id" integer NOT NULL,
	"text" text NOT NULL,
	"image_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_profiles" (
	"id" serial PRIMARY KEY,
	"token_hash" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"handle" text NOT NULL UNIQUE,
	"bio" text DEFAULT '' NOT NULL,
	"avatar_url" text DEFAULT '' NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "social_follows_following_idx" ON "social_follows" ("following_id");--> statement-breakpoint
CREATE INDEX "social_posts_profile_idx" ON "social_posts" ("profile_id");--> statement-breakpoint
CREATE INDEX "social_posts_created_idx" ON "social_posts" ("created_at");--> statement-breakpoint
ALTER TABLE "social_follows" ADD CONSTRAINT "social_follows_follower_id_social_profiles_id_fkey" FOREIGN KEY ("follower_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "social_follows" ADD CONSTRAINT "social_follows_following_id_social_profiles_id_fkey" FOREIGN KEY ("following_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "social_likes" ADD CONSTRAINT "social_likes_post_id_social_posts_id_fkey" FOREIGN KEY ("post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "social_likes" ADD CONSTRAINT "social_likes_profile_id_social_profiles_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_profile_id_social_profiles_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "social_profiles"("id") ON DELETE CASCADE;