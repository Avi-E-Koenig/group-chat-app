CREATE TABLE "auth"."limit_warning" (
	"month" date PRIMARY KEY NOT NULL,
	"sent_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
GRANT SELECT, INSERT ON auth.limit_warning TO usuals_auth;
