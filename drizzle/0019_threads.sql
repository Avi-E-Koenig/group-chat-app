CREATE TABLE "thread_members" (
	"thread_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"last_read_seq" integer NOT NULL,
	CONSTRAINT "thread_members_thread_id_profile_id_pk" PRIMARY KEY("thread_id","profile_id")
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "parent_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_id_unique" UNIQUE("conversation_id","id");--> statement-breakpoint
ALTER TABLE "thread_members" ADD CONSTRAINT "thread_members_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thread_members" ADD CONSTRAINT "thread_in_conversation" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messages"("conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thread_members_profile_id_conversation_id_index" ON "thread_members" USING btree ("profile_id","conversation_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "parent_in_same_conversation" FOREIGN KEY ("conversation_id","parent_id") REFERENCES "public"."messages"("conversation_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_in_thread" ON "messages" USING btree ("parent_id","seq") WHERE "messages"."parent_id" is not null;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "not_its_own_parent" CHECK ("messages"."parent_id" <> "messages"."id");
--> statement-breakpoint
ALTER TABLE thread_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT ON thread_members TO usuals_app;
--> statement-breakpoint
-- Their own row only. Others in the channel must not learn how far someone has read.
CREATE POLICY read_own ON thread_members FOR SELECT TO usuals_app
  USING (profile_id = access.me() AND access.in_conversation(conversation_id));
--> statement-breakpoint
-- As in 0016, and it takes them out of the channel's threads. Coming back doesn't bring those marks back.
CREATE OR REPLACE FUNCTION access.after_leaving() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  this_one text := pg_current_xact_id()::text;
BEGIN
  INSERT INTO public.realtime_jobs (kind, profile_id, payload)
    SELECT DISTINCT 'revoke', g.profile_id, jsonb_build_object('transaction', this_one) FROM gone g
      WHERE NOT EXISTS (
        SELECT FROM public.realtime_jobs j
          WHERE j.profile_id = g.profile_id AND j.done_at IS NULL AND j.payload ->> 'transaction' = this_one
      );
  DELETE FROM public.notifications n USING gone g
    WHERE n.recipient_id = g.profile_id AND n.conversation_id = g.conversation_id;
  DELETE FROM public.thread_members t USING gone g
    WHERE t.profile_id = g.profile_id AND t.conversation_id = g.conversation_id;
  WITH dropped AS (
    DELETE FROM public.meetup_going w USING gone g, public.meetups u
      WHERE w.meetup_id = u.id AND w.profile_id = g.profile_id AND u.conversation_id = g.conversation_id
        AND u.starts_local AT TIME ZONE u.time_zone > clock_timestamp()
      RETURNING w.meetup_id
  )
  UPDATE public.meetups u SET rev = u.rev + 1 WHERE u.id IN (SELECT d.meetup_id FROM dropped d);
  DELETE FROM public.conversations c USING (SELECT DISTINCT g.conversation_id FROM gone g) g
    WHERE c.id = g.conversation_id AND c.kind IN ('private', 'dm')
      AND NOT EXISTS (SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- As unread() in 0006, but replies are in `threads` and not in the channel's own counts, mentions included. Reading the
-- channel says nothing about them. Only threads with something unread are listed. New columns need a new function, and
-- the version that is still running calls the old one.
CREATE FUNCTION access.unread_with_threads(conversation text DEFAULT NULL)
  RETURNS TABLE (
    conversation_id text, latest_seq integer, read_seq integer, unread integer, mentions integer, threads jsonb
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.id, c.last_seq, m.last_read_seq, (
      SELECT count(*)::integer FROM (
        SELECT x.seq FROM public.messages x
          WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq AND x.parent_id IS NULL
            AND x.author_id <> access.me() AND x.deleted_at IS NULL
          LIMIT 100
      ) counted
    ), (
      SELECT count(*)::integer FROM (
        SELECT n.id FROM public.notifications n JOIN public.messages x ON x.id = n.message_id
          WHERE n.recipient_id = access.me() AND n.kind = 'mention'
            AND n.conversation_id = c.id AND n.seq > m.last_read_seq AND x.parent_id IS NULL
          LIMIT 100
      ) mentioned
    ), (
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.thread_id, 'latestSeq', replies.latest, 'readSeq', t.last_read_seq, 'count', replies.unread,
        'mentions', (
          SELECT count(*) FROM (
            SELECT n.id FROM public.notifications n JOIN public.messages x ON x.id = n.message_id
              WHERE n.recipient_id = access.me() AND n.kind = 'mention'
                AND n.conversation_id = c.id AND n.seq > t.last_read_seq AND x.parent_id = t.thread_id
              LIMIT 100
          ) mentioned
        )
      ) ORDER BY replies.latest DESC)
      FROM public.thread_members t
      CROSS JOIN LATERAL (
        SELECT count(*) AS unread, max(newest.seq) AS latest FROM (
          SELECT x.seq FROM public.messages x
            WHERE x.parent_id = t.thread_id AND x.seq > t.last_read_seq
              AND x.author_id <> access.me() AND x.deleted_at IS NULL
            ORDER BY x.seq DESC LIMIT 100
        ) newest
      ) replies
      WHERE t.profile_id = access.me() AND t.conversation_id = c.id AND replies.unread > 0
    )
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.profile_id = access.me() AND (conversation IS NULL OR c.id = conversation);
  END;
--> statement-breakpoint
-- Moves the user's own position in a thread, as mark_read does for a channel: forward only, and never past the newest
-- message. No row when nothing moved, or when the thread isn't one of theirs.
CREATE FUNCTION access.mark_thread_read(thread text, up_to integer) RETURNS TABLE (channel text, seq integer)
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.thread_members t SET last_read_seq = least(up_to, c.last_seq)
      FROM public.conversations c
      WHERE t.thread_id = thread AND t.profile_id = access.me() AND c.id = t.conversation_id
        AND access.in_conversation(c.id) AND least(up_to, c.last_seq) > t.last_read_seq
      RETURNING t.conversation_id, t.last_read_seq;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.unread_with_threads(text), access.mark_thread_read(text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.unread_with_threads(text), access.mark_thread_read(text, integer) TO usuals_app;
