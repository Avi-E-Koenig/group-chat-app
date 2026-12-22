-- It took the whole row, and the live server then refuses to add a column to the table. Now it takes the id. This is all
-- one transaction, so nobody can send in between.
DROP FUNCTION access.notify_mentioned(public.messages);
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "body_length";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "edited_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "body_length" CHECK (case when "messages"."deleted_at" is null then length("messages"."body") between 1 and 4000 else "messages"."body" = '' end);--> statement-breakpoint
CREATE FUNCTION access.notify_mentioned(message text) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
      SELECT m.profile_id, 'mention', x.conversation_id, x.id, x.seq
      FROM public.messages x
      JOIN public.conversation_members m ON m.conversation_id = x.conversation_id AND m.profile_id <> x.author_id
      JOIN public.conversations c ON c.id = x.conversation_id
      JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
      WHERE x.id = message
        AND m.profile_id IN (
          SELECT token.match[1] FROM regexp_matches(x.body, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match)
        )
      ON CONFLICT DO NOTHING;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.notify_mentioned(text) FROM PUBLIC;
--> statement-breakpoint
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
  PERFORM access.notify_mentioned(sent.id);
  RETURN NEXT sent;
END $$;
--> statement-breakpoint
-- Your own message, while you are in the conversation. Takes the conversation's lock first, like sending, so the
-- check can't be overtaken. Someone who was already mentioned isn't notified again, and someone no longer mentioned
-- loses the notification. Returns no row for a message that isn't yours, is deleted or doesn't exist.
CREATE FUNCTION access.edit_message(message text, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO current FROM public.messages m
    WHERE m.id = message AND m.author_id = access.me() AND m.deleted_at IS NULL;
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id) THEN
    RETURN;
  END IF;

  IF current.body <> content THEN
    UPDATE public.messages m SET body = content, edited_at = clock_timestamp(), rev = m.rev + 1
      WHERE m.id = message RETURNING * INTO current;
    DELETE FROM public.notifications n
      WHERE n.message_id = message AND n.kind = 'mention'
        AND n.recipient_id NOT IN (SELECT token.match[1] FROM regexp_matches(content, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match));
    PERFORM access.notify_mentioned(message);
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
-- As above. The text and the notifications are gone for good, and the row stays so that seq keeps no gap.
CREATE FUNCTION access.delete_message(message text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO current FROM public.messages m WHERE m.id = message AND m.author_id = access.me();
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id) THEN
    RETURN;
  END IF;

  IF current.deleted_at IS NULL THEN
    UPDATE public.messages m SET body = '', deleted_at = clock_timestamp(), rev = m.rev + 1
      WHERE m.id = message RETURNING * INTO current;
    DELETE FROM public.notifications n WHERE n.message_id = message;
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.edit_message(text, text), access.delete_message(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.edit_message(text, text), access.delete_message(text) TO usuals_app;
