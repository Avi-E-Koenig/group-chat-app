CREATE TYPE "public"."notification_kind" AS ENUM('mention');--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" text PRIMARY KEY DEFAULT uuidv7()::text NOT NULL,
	"recipient_id" text NOT NULL,
	"kind" "notification_kind" NOT NULL,
	"conversation_id" text NOT NULL,
	"message_id" text NOT NULL,
	"seq" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_recipient_id_kind_message_id_unique" UNIQUE("recipient_id","kind","message_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_profiles_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_recipient_id_conversation_id_seq_index" ON "notifications" USING btree ("recipient_id","conversation_id","seq");--> statement-breakpoint
CREATE INDEX "notifications_message_id_index" ON "notifications" USING btree ("message_id");
--> statement-breakpoint
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT ON notifications TO usuals_app;
--> statement-breakpoint
-- Being the recipient isn't enough: someone who has left the channel loses these with it.
CREATE POLICY read_own ON notifications FOR SELECT TO usuals_app
  USING (recipient_id = access.me() AND access.in_conversation(conversation_id));
--> statement-breakpoint
-- Reads the mentions from the text itself, so nobody can notify someone they didn't mention. Only people who are in
-- the conversation now, never the author, and once per message however often it runs. The app can't call it.
CREATE FUNCTION access.notify_mentioned(message public.messages) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
      SELECT m.profile_id, 'mention', message.conversation_id, message.id, message.seq
      FROM public.conversation_members m
      JOIN public.conversations c ON c.id = m.conversation_id
      JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
      WHERE m.conversation_id = message.conversation_id AND m.profile_id <> message.author_id
        AND m.profile_id IN (SELECT found[1] FROM regexp_matches(message.body, '<@([A-Za-z0-9_-]+)>', 'g') found)
      ON CONFLICT DO NOTHING;
  END;
--> statement-breakpoint
-- As in 0001, and it records the mentions in the same transaction.
CREATE OR REPLACE FUNCTION access.send_message(conversation text, client_id uuid, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_seq integer;
  sent public.messages;
BEGIN
  SELECT c.last_seq + 1 INTO next_seq FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  -- Asked under the lock: a send that waited must not outlive a removal that didn't.
  IF next_seq IS NULL OR NOT access.in_conversation(conversation) THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT * FROM public.messages m
    WHERE m.conversation_id = conversation AND m.author_id = access.me() AND m.client_msg_id = client_id;
  IF FOUND THEN
    RETURN;
  END IF;

  UPDATE public.conversations SET last_seq = next_seq WHERE id = conversation;
  INSERT INTO public.messages (conversation_id, seq, author_id, client_msg_id, body)
    VALUES (conversation, next_seq, access.me(), client_id, content) RETURNING * INTO sent;
  PERFORM access.notify_mentioned(sent);
  RETURN NEXT sent;
END $$;
--> statement-breakpoint
-- As in 0005, with how many of the unread messages mention the user. A new column needs a new function.
DROP FUNCTION access.unread(text);
--> statement-breakpoint
CREATE FUNCTION access.unread(conversation text DEFAULT NULL)
  RETURNS TABLE (conversation_id text, latest_seq integer, read_seq integer, unread integer, mentions integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.id, c.last_seq, m.last_read_seq, (
      SELECT count(*)::integer FROM (
        SELECT x.seq FROM public.messages x
          WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq
            AND x.author_id <> access.me() AND x.deleted_at IS NULL
          LIMIT 100
      ) counted
    ), (
      SELECT count(*)::integer FROM (
        SELECT n.id FROM public.notifications n
          WHERE n.recipient_id = access.me() AND n.kind = 'mention'
            AND n.conversation_id = c.id AND n.seq > m.last_read_seq
          LIMIT 100
      ) mentioned
    )
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.profile_id = access.me() AND (conversation IS NULL OR c.id = conversation);
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.notify_mentioned(public.messages), access.unread(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.unread(text) TO usuals_app;
