-- A direct message with only one of the two left in the club. The one who stayed can read it and delete their own
-- messages, and nothing else happens in there any more. Coming back to the club doesn't open it again.
CREATE FUNCTION access.is_closed(conversation text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (SELECT FROM public.conversations c WHERE c.id = conversation AND c.kind = 'dm')
    AND (SELECT count(*) FROM public.conversation_members m WHERE m.conversation_id = conversation) < 2;
--> statement-breakpoint
-- As in 0009, without the closed ones: they need no live connection, and people who come and go must not use up
-- anyone's 150.
CREATE OR REPLACE FUNCTION access.room_for(person text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN greatest(0, 150 - (
    SELECT count(*) FROM public.conversation_members m
      WHERE m.profile_id = person AND NOT access.is_closed(m.conversation_id)
  ))::integer;
--> statement-breakpoint
-- As in 0005, without the closed ones.
CREATE OR REPLACE FUNCTION access.lock_live_access(session_id text) RETURNS TABLE (ms_left bigint, conversation_ids text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  my_clubs text[];
BEGIN
  SELECT extract(epoch FROM s.expires_at - clock_timestamp()) * 1000 INTO ms_left FROM auth.session s
    WHERE s.id = session_id AND s.user_id = access.me()
    FOR SHARE;
  IF NOT FOUND OR ms_left <= 0 THEN
    RETURN;
  END IF;
  -- Clubs before conversations, the order in which leaving a club deletes them. The other way round could deadlock.
  my_clubs := ARRAY(
    SELECT cm.club_id FROM public.club_members cm WHERE cm.profile_id = access.me() ORDER BY cm.club_id FOR SHARE
  );
  conversation_ids := ARRAY(
    SELECT m.conversation_id
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.profile_id = access.me() AND c.club_id = ANY(my_clubs) AND NOT access.is_closed(c.id)
    ORDER BY m.conversation_id
    FOR KEY SHARE OF m
  );
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- As in 0009. A direct message that both have left goes too.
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
  DELETE FROM public.conversations c USING (SELECT DISTINCT g.conversation_id FROM gone g) g
    WHERE c.id = g.conversation_id AND c.kind IN ('private', 'dm')
      AND NOT EXISTS (SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- As in 0007, and not into a closed one. Asked under the lock that a removal takes too.
CREATE OR REPLACE FUNCTION access.send_message(conversation text, client_id uuid, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_seq integer;
  sent public.messages;
BEGIN
  -- Before the lock as well: waiting for it would show that the conversation exists.
  IF NOT access.in_conversation(conversation) THEN
    RETURN;
  END IF;
  SELECT c.last_seq + 1 INTO next_seq FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  -- Asked under the lock: a send that waited must not outlive a removal that didn't.
  IF next_seq IS NULL OR NOT access.in_conversation(conversation) OR access.is_closed(conversation) THEN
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
-- As in 0009, but only for the club's members and never for a direct message. Anyone else would wait for the club,
-- and learn from it that the ID exists.
CREATE OR REPLACE FUNCTION access.lock_channel(channel text) RETURNS public.conversations
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  locked public.conversations;
BEGIN
  PERFORM FROM public.clubs k WHERE k.id = (
    SELECT c.club_id FROM public.conversations c WHERE c.id = channel AND c.kind <> 'dm' AND access.in_club(c.club_id)
  ) FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO locked FROM public.conversations c WHERE c.id = channel AND c.kind <> 'dm' FOR UPDATE;
  RETURN locked;
END $$;
--> statement-breakpoint
-- As in 0010, and not in a closed one.
CREATE OR REPLACE FUNCTION access.edit_message(message text, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
  already text[];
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
    DELETE FROM public.notifications n
      WHERE n.message_id = message AND n.kind = 'mention'
        AND n.recipient_id NOT IN (SELECT token.match[1] FROM regexp_matches(content, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match));
    PERFORM access.notify_mentioned(message, already);
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
-- As in 0010, but in a direct message everyone deletes only their own, whatever their role.
CREATE OR REPLACE FUNCTION access.delete_message(message text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  club text;
  is_dm boolean;
  current public.messages;
BEGIN
  -- Asked before the locks as well, so that nobody waits for a message they can't see: waiting would show it exists.
  SELECT c.club_id, c.kind = 'dm' INTO club, is_dm FROM public.conversations c JOIN public.messages m ON m.conversation_id = c.id
    WHERE m.id = message AND access.in_conversation(c.id);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- Holding the club stops a demotion halfway. Everything that needs both takes the club first.
  PERFORM FROM public.clubs k WHERE k.id = club FOR SHARE;
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message) FOR UPDATE;
  SELECT * INTO current FROM public.messages m WHERE m.id = message;
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id)
    OR NOT coalesce(current.author_id = access.me() OR (NOT is_dm AND access.role_in(club) IN ('owner', 'admin')), false) THEN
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
-- A message to someone in the club, in the conversation the two have there or else in a new one. It starts with its
-- first message, so nobody sees an empty one. The club's lock keeps it to one per pair, also when both write at the
-- same moment, and nobody can be removed meanwhile. Then the profiles, in one order, and the conversation last.
-- Returns no row for someone who isn't in the club, which looks the same as someone who doesn't exist.
CREATE FUNCTION access.send_direct(the_club text, person text, client_id uuid, content text)
  RETURNS TABLE (conversation text, message text, seq integer, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Before the lock as well: a stranger to the club has nothing to wait for.
  IF person = access.me() OR NOT access.in_club(the_club) THEN
    RETURN;
  END IF;
  PERFORM FROM public.clubs c WHERE c.id = the_club FOR NO KEY UPDATE;
  IF NOT access.in_club(the_club)
    OR NOT EXISTS (SELECT FROM public.club_members m WHERE m.club_id = the_club AND m.profile_id = person) THEN
    RETURN;
  END IF;

  -- An earlier attempt that arrived without them knowing. If one of the two has left since, that conversation is
  -- closed, and the same message must not turn up in a new one.
  SELECT m.conversation_id, m.id, m.seq INTO conversation, message, seq FROM public.messages m
    WHERE m.author_id = access.me() AND m.client_msg_id = client_id AND m.conversation_id IN (
      SELECT c.id FROM public.conversations c JOIN public.conversation_members x ON x.conversation_id = c.id
        WHERE c.club_id = the_club AND c.kind = 'dm' AND x.profile_id IN (access.me(), person)
    );
  IF FOUND THEN
    -- Not the one with somebody else, should an ID ever be used for two people.
    IF access.in_conversation(conversation) AND (access.is_closed(conversation) OR EXISTS (
      SELECT FROM public.conversation_members x WHERE x.conversation_id = conversation AND x.profile_id = person
    )) THEN
      tell := '{}';
      RETURN NEXT;
    END IF;
    RETURN;
  END IF;

  SELECT c.id INTO conversation FROM public.conversations c
    JOIN public.conversation_members mine ON mine.conversation_id = c.id AND mine.profile_id = access.me()
    JOIN public.conversation_members theirs ON theirs.conversation_id = c.id AND theirs.profile_id = person
    WHERE c.club_id = the_club AND c.kind = 'dm';
  tell := '{}';
  IF NOT FOUND THEN
    PERFORM FROM public.profiles p WHERE p.id IN (access.me(), person) ORDER BY p.id FOR NO KEY UPDATE;
    refusal := CASE
      -- Otherwise one person could fill up someone else's list. Leaving the club doesn't start the count again.
      WHEN (
        SELECT count(*) FROM public.conversations c JOIN public.messages m ON m.conversation_id = c.id AND m.seq = 1
          WHERE c.kind = 'dm' AND c.created_at > now() - interval '1 day' AND m.author_id = access.me()
      ) >= 20 THEN 'too-many-new-messages'
      WHEN access.room_for(access.me()) < 1 THEN 'too-many-channels'
      WHEN access.room_for(person) < 1 THEN 'person-has-too-many'
    END;
    IF refusal IS NOT NULL THEN
      RETURN NEXT;
      RETURN;
    END IF;
    INSERT INTO public.conversations (club_id, kind) VALUES (the_club, 'dm') RETURNING id INTO conversation;
    INSERT INTO public.conversation_members (conversation_id, profile_id)
      VALUES (conversation, access.me()), (conversation, person);
    tell := ARRAY[access.me(), person];
  END IF;
  SELECT sent.id, sent.seq INTO message, seq FROM access.send_message(conversation, client_id, content) sent;
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.is_closed(text), access.send_direct(text, text, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.send_direct(text, text, uuid, text) TO usuals_app;
