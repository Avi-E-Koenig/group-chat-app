-- As in 0009: every message goes through this table, so it doesn't queue behind someone and hold up the rest.
DO $$
BEGIN
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE messages IN ACCESS EXCLUSIVE MODE NOWAIT;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(0.1);
    END;
  END LOOP;
  RAISE EXCEPTION 'The table was never free' USING ERRCODE = 'lock_not_available';
END $$;
--> statement-breakpoint
-- Checking every row under this lock is fine because the live table is small. A big one would need NOT VALID here, and a
-- second step that validates it.
ALTER TABLE "messages" DROP CONSTRAINT "body_length";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "body_length" CHECK (case when "messages"."deleted_at" is null then length("messages"."body") <= 4000 else "messages"."body" = '' end);
--> statement-breakpoint
-- `send_message` as in 0022, with photos: their ids in order, and a description or null for each. It has a name of its own,
-- so Postgres never has to choose between two with the same one.
CREATE FUNCTION access.send_with_photos(
  conversation text, client_id uuid, content text, parent text, photos text[], descriptions text[]
) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_seq integer;
  is_dm boolean;
  above public.messages;
  sent public.messages;
  usable integer;
BEGIN
  -- Before the lock as well: waiting for it would show that the conversation exists.
  IF NOT access.in_conversation(conversation) THEN
    RETURN;
  END IF;
  SELECT c.last_seq + 1, c.kind = 'dm' INTO next_seq, is_dm
    FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  -- Asked under the lock: a send that waited must not outlive a removal that didn't.
  IF next_seq IS NULL OR NOT access.in_conversation(conversation) OR access.is_closed(conversation) THEN
    RETURN;
  END IF;

  SELECT * INTO sent FROM public.messages m
    WHERE m.conversation_id = conversation AND m.author_id = access.me() AND m.client_msg_id = client_id;
  IF FOUND THEN
    IF sent.parent_id IS NOT DISTINCT FROM parent THEN
      RETURN NEXT sent;
    END IF;
    RETURN;
  END IF;

  IF parent IS NOT NULL THEN
    SELECT * INTO above FROM public.messages m
      WHERE m.id = parent AND m.conversation_id = conversation AND m.parent_id IS NULL;
    IF NOT FOUND OR is_dm THEN
      RETURN;
    END IF;
    IF above.deleted_at IS NOT NULL AND NOT EXISTS (SELECT FROM public.messages r WHERE r.parent_id = parent) THEN
      RETURN;
    END IF;
  END IF;

  -- The length of a missing list isn't 0 but null, which would pass every check here.
  IF photos IS NULL OR (content = '' AND cardinality(photos) = 0) THEN
    RAISE EXCEPTION 'A message needs text or a photo' USING ERRCODE = 'check_violation';
  END IF;
  -- Their own, from here and in no message yet. The clean-up of unsent ones locks the same rows, so one of the two sees
  -- what the other did. The new message isn't visible to anyone, so nobody can hold it and wait for these.
  PERFORM FROM public.attachments a
    WHERE a.id = ANY(photos) AND a.uploader_id = access.me() AND a.conversation_id = conversation AND a.message_id IS NULL
    ORDER BY a.id FOR UPDATE;
  GET DIAGNOSTICS usable = ROW_COUNT;
  IF usable <> cardinality(photos) THEN
    RETURN;
  END IF;

  UPDATE public.conversations SET last_seq = next_seq WHERE id = conversation;
  INSERT INTO public.messages (conversation_id, seq, author_id, client_msg_id, body, parent_id)
    VALUES (conversation, next_seq, access.me(), client_id, content, parent) RETURNING * INTO sent;
  UPDATE public.attachments a SET message_id = sent.id, position = chosen.place - 1, description = chosen.description
    FROM unnest(photos, descriptions) WITH ORDINALITY AS chosen(id, description, place) WHERE a.id = chosen.id;
  PERFORM access.notify_mentioned(sent.id);
  IF parent IS NOT NULL THEN
    PERFORM access.join_thread(sent.id, ARRAY[above.author_id, sent.author_id] || ARRAY(
      SELECT n.recipient_id FROM public.notifications n WHERE n.message_id = sent.id AND n.kind = 'mention'
    ));
    -- One row each: a mention says enough. None for whoever muted the channel, whom only mentions reach.
    INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
      SELECT t.profile_id, 'reply', sent.conversation_id, sent.id, sent.seq FROM public.thread_members t
        WHERE t.thread_id = parent AND t.profile_id <> sent.author_id
          AND NOT access.has_muted(t.profile_id, sent.conversation_id) AND NOT EXISTS (
          SELECT FROM public.notifications n WHERE n.message_id = sent.id AND n.recipient_id = t.profile_id
        )
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEXT sent;
END $$;
--> statement-breakpoint
-- The running site calls this one, and `send_direct` the one with three arguments, which calls this.
CREATE OR REPLACE FUNCTION access.send_message(conversation text, client_id uuid, content text, parent text)
  RETURNS SETOF public.messages
  LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT * FROM access.send_with_photos(conversation, client_id, content, parent, '{}', '{}');
$$;
--> statement-breakpoint
-- As in 0022, and a message with photos can lose its text.
CREATE OR REPLACE FUNCTION access.edit_message(message text, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
  already text[];
  dropped text[];
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO current FROM public.messages m
    WHERE m.id = message AND m.author_id = access.me() AND m.deleted_at IS NULL;
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id)
    OR access.is_closed(current.conversation_id) THEN
    RETURN;
  END IF;

  IF content = '' AND NOT EXISTS (SELECT FROM public.attachments a WHERE a.message_id = message) THEN
    RAISE EXCEPTION 'A message needs text or a photo' USING ERRCODE = 'check_violation';
  END IF;

  IF current.body <> content THEN
    already := ARRAY(
      SELECT token.match[1] FROM regexp_matches(current.body, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match)
    );
    UPDATE public.messages m SET body = content, edited_at = clock_timestamp(), rev = m.rev + 1
      WHERE m.id = message RETURNING * INTO current;
    WITH gone AS (
      DELETE FROM public.notifications n
        WHERE n.message_id = message AND n.kind = 'mention'
          AND n.recipient_id NOT IN (SELECT token.match[1] FROM regexp_matches(content, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match))
        RETURNING n.recipient_id
    )
    SELECT array_agg(g.recipient_id) INTO dropped FROM gone g;
    PERFORM access.notify_mentioned(message, already);
    IF current.parent_id IS NOT NULL THEN
      INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
        SELECT t.profile_id, 'reply', current.conversation_id, current.id, current.seq FROM public.thread_members t
          WHERE t.thread_id = current.parent_id AND t.profile_id = ANY(dropped)
            AND NOT access.has_muted(t.profile_id, current.conversation_id)
        ON CONFLICT DO NOTHING;
      DELETE FROM public.notifications n
        WHERE n.message_id = message AND n.kind = 'reply' AND EXISTS (
          SELECT FROM public.notifications o
            WHERE o.message_id = message AND o.kind = 'mention' AND o.recipient_id = n.recipient_id
        );
      PERFORM access.join_thread(message, ARRAY(
        SELECT n.recipient_id FROM public.notifications n WHERE n.message_id = message AND n.kind = 'mention'
      ));
    END IF;
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.send_with_photos(text, uuid, text, text, text[], text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.send_with_photos(text, uuid, text, text, text[], text[]) TO usuals_app;
