ALTER TYPE "public"."notification_kind" ADD VALUE 'reply';--> statement-breakpoint
-- Lets those of `people` who are in the channel into the reply's thread, from just before this reply: it counts as
-- unread, and older ones don't. Whoever is in it already keeps their place.
CREATE FUNCTION access.join_thread(reply text, people text[]) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    INSERT INTO public.thread_members (thread_id, conversation_id, profile_id, last_read_seq)
      SELECT x.parent_id, x.conversation_id, m.profile_id, x.seq - 1
      FROM public.messages x
      JOIN public.conversations c ON c.id = x.conversation_id
      JOIN public.conversation_members m ON m.conversation_id = x.conversation_id
      JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
      WHERE x.id = reply AND x.parent_id IS NOT NULL AND m.profile_id = ANY(people)
      ON CONFLICT DO NOTHING;
  END;
--> statement-breakpoint
-- As in 0012, and with `parent` it is a reply. Nothing comes back for a parent that can't have one: it is in another
-- conversation, a reply itself, in a direct message, or deleted without replies. The channel's lock keeps the parent
-- from being deleted meanwhile. A retry has to name the same parent, or the first attempt would be taken for another.
CREATE FUNCTION access.send_message(conversation text, client_id uuid, content text, parent text)
  RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_seq integer;
  is_dm boolean;
  above public.messages;
  sent public.messages;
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

  UPDATE public.conversations SET last_seq = next_seq WHERE id = conversation;
  INSERT INTO public.messages (conversation_id, seq, author_id, client_msg_id, body, parent_id)
    VALUES (conversation, next_seq, access.me(), client_id, content, parent) RETURNING * INTO sent;
  PERFORM access.notify_mentioned(sent.id);
  IF parent IS NOT NULL THEN
    PERFORM access.join_thread(sent.id, ARRAY[above.author_id, sent.author_id] || ARRAY(
      SELECT n.recipient_id FROM public.notifications n WHERE n.message_id = sent.id AND n.kind = 'mention'
    ));
    -- One row each: a mention says enough.
    INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
      SELECT t.profile_id, 'reply', sent.conversation_id, sent.id, sent.seq FROM public.thread_members t
        WHERE t.thread_id = parent AND t.profile_id <> sent.author_id AND NOT EXISTS (
          SELECT FROM public.notifications n WHERE n.message_id = sent.id AND n.recipient_id = t.profile_id
        )
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEXT sent;
END $$;
--> statement-breakpoint
-- For the version that is still running, and for direct messages.
CREATE OR REPLACE FUNCTION access.send_message(conversation text, client_id uuid, content text)
  RETURNS SETOF public.messages
  LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT * FROM access.send_message(conversation, client_id, content, NULL::text);
$$;
--> statement-breakpoint
-- As in 0012, and in a reply it keeps to one row for each person: a mention that comes in takes the place of the row for
-- the reply, and one that goes leaves that row to whoever is in the thread. Someone newly mentioned is in it from now on.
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
REVOKE ALL ON FUNCTION access.join_thread(text, text[]), access.send_message(text, uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.send_message(text, uuid, text, text) TO usuals_app;
