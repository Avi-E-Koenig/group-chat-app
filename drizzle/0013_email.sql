CREATE TABLE "auth"."email_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "auth"."email_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"address" text NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "email_log_sent_at_index" ON "auth"."email_log" USING btree ("sent_at");
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON auth.email_log TO usuals_auth;
--> statement-breakpoint
-- From now on only a confirmed address signs in, and an emailed link is what confirms it. These are our own accounts,
-- which have no mailbox to open one in. Anyone else chooses a new password through the link once.
UPDATE auth."user" SET email_verified = true
  WHERE email IN ('avery@usuals.example', 'billie@usuals.example', 'smoke@avi-koenig.dev');
--> statement-breakpoint
-- Nobody else keeps a session from before that rule.
DELETE FROM auth.session s USING auth."user" u WHERE u.id = s.user_id AND NOT u.email_verified;
