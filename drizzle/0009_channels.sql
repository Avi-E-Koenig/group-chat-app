-- Both tables at once or neither. The running site takes them in either order, so waiting for one while holding the
-- other could deadlock. A failed attempt lets go of both.
DO $$
BEGIN
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE conversations, conversation_members IN ACCESS EXCLUSIVE MODE NOWAIT;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(0.1);
    END;
  END LOOP;
  RAISE EXCEPTION 'The tables were never free' USING ERRCODE = 'lock_not_available';
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "one_public_channel_per_name" ON "conversations" USING btree ("club_id",lower("name")) WHERE "conversations"."kind" = 'public';--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "channel_name_length" CHECK ("conversations"."name" is null or length("conversations"."name") between 1 and 40);--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "topic_length" CHECK (length("conversations"."topic") <= 200);--> statement-breakpoint
-- Every way out of a conversation ends here: leaving it, being taken out, leaving the club, or its deletion. In the
-- same transaction their live access is queued for cutting off (once per person) and their notifications go. A private
-- channel nobody is in any more goes too, because nobody could ever reach it again.
CREATE FUNCTION access.after_leaving() RETURNS trigger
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
    WHERE c.id = g.conversation_id AND c.kind = 'private'
      AND NOT EXISTS (SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER after_leaving AFTER DELETE ON conversation_members
  REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION access.after_leaving();
--> statement-breakpoint
-- How many more conversations someone can be in. Lock their profile first.
CREATE FUNCTION access.room_for(person text) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN greatest(0, 150 - (SELECT count(*) FROM public.conversation_members m WHERE m.profile_id = person))::integer;
--> statement-breakpoint
-- As in 0008, except that a club with more public channels than someone has room for lets them into the first ones
-- instead of turning them away. Otherwise a few people could close a club by filling it with channels.
CREATE OR REPLACE FUNCTION access.join_club(code text) RETURNS TABLE (club text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  channels text[];
BEGIN
  SELECT c.id INTO club FROM public.clubs c WHERE c.invite_code = code FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF access.in_club(club) THEN
    RETURN NEXT;
    RETURN;
  END IF;
  PERFORM FROM public.profiles p WHERE p.id = access.me() FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  channels := ARRAY(
    SELECT c.id FROM public.conversations c WHERE c.club_id = club AND c.kind = 'public'
      ORDER BY c.is_main DESC, c.created_at, c.id LIMIT access.room_for(access.me())
  );
  -- Waits for messages on their way, and holds up new ones, so that "everything read" is exact.
  PERFORM FROM public.conversations c WHERE c.id = ANY(channels) ORDER BY c.id FOR KEY SHARE;
  refusal := CASE
    WHEN (SELECT count(*) FROM public.club_members m WHERE m.club_id = club) >= 200 THEN 'club-full'
    ELSE access.over_limit(1)
  END;
  IF refusal IS NULL THEN
    INSERT INTO public.club_members (club_id, profile_id) VALUES (club, access.me());
    INSERT INTO public.conversation_members (conversation_id, profile_id) SELECT unnest(channels), access.me();
  ELSE
    club := NULL;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- The functions below answer with the channel, or with why not, or with no row when the user may not or there is no
-- such channel. `tell` is everyone whose list of channels looks different now: the club for a public channel, and
-- only its own members for a private one.
CREATE FUNCTION access.audience(channel text) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (
    SELECT CASE c.kind
      WHEN 'public' THEN ARRAY(SELECT m.profile_id FROM public.club_members m WHERE m.club_id = c.club_id)
      ELSE ARRAY(SELECT m.profile_id FROM public.conversation_members m WHERE m.conversation_id = c.id)
    END FROM public.conversations c WHERE c.id = channel
  );
--> statement-breakpoint
-- Locks the club and then the channel, which holds up messages too: nobody is taken out while they are sending.
-- Returns the channel as it is under those locks, or null. Not for DMs.
CREATE FUNCTION access.lock_channel(channel text) RETURNS public.conversations
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  locked public.conversations;
BEGIN
  PERFORM FROM public.clubs k WHERE k.id = (SELECT c.club_id FROM public.conversations c WHERE c.id = channel)
    FOR NO KEY UPDATE;
  SELECT * INTO locked FROM public.conversations c WHERE c.id = channel AND c.kind <> 'dm' FOR UPDATE;
  RETURN locked;
END $$;
--> statement-breakpoint
CREATE FUNCTION access.name_taken(club text, channel_name text, except_channel text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.conversations c
      WHERE c.club_id = club AND c.kind = 'public' AND lower(c.name) = lower(channel_name)
        AND c.id IS DISTINCT FROM except_channel
  );
--> statement-breakpoint
CREATE FUNCTION access.create_channel(club text, channel_name text, channel_topic text, is_private boolean)
  RETURNS TABLE (channel text, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = club FOR NO KEY UPDATE;
  IF NOT access.in_club(club) THEN
    RETURN;
  END IF;
  PERFORM FROM public.profiles p WHERE p.id = access.me() FOR NO KEY UPDATE;
  refusal := CASE
    -- Counts only their own. A limit for the club would tell people that it has channels they can't see.
    WHEN (SELECT count(*) FROM public.conversations c WHERE c.club_id = club AND c.created_by = access.me()) >= 20
      THEN 'too-many-created'
    WHEN access.room_for(access.me()) < 1 THEN 'too-many-channels'
    WHEN NOT is_private AND access.name_taken(club, channel_name, NULL) THEN 'name-taken'
  END;
  IF refusal IS NULL THEN
    INSERT INTO public.conversations (club_id, kind, name, topic, created_by, created_at)
      VALUES (club, (CASE WHEN is_private THEN 'private' ELSE 'public' END)::public.conversation_kind,
        channel_name, channel_topic, access.me(), clock_timestamp())
      RETURNING id INTO channel;
    INSERT INTO public.conversation_members (conversation_id, profile_id) VALUES (channel, access.me());
    tell := access.audience(channel);
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Anyone in the channel.
CREATE FUNCTION access.edit_channel(the_channel text, channel_name text, channel_topic text)
  RETURNS TABLE (channel text, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.conversations := access.lock_channel(the_channel);
BEGIN
  IF it.id IS NULL OR NOT access.in_conversation(it.id) THEN
    RETURN;
  END IF;
  IF it.kind = 'public' AND access.name_taken(it.club_id, channel_name, it.id) THEN
    refusal := 'name-taken';
  ELSE
    UPDATE public.conversations c SET name = channel_name, topic = channel_topic WHERE c.id = it.id;
    channel := it.id;
    tell := access.audience(it.id);
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Whoever made it, the owner or an admin, as long as they are in it. Never the main one.
CREATE FUNCTION access.delete_channel(the_channel text) RETURNS TABLE (channel text, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.conversations := access.lock_channel(the_channel);
BEGIN
  IF it.id IS NULL OR it.is_main OR NOT access.in_conversation(it.id)
    OR NOT coalesce(it.created_by = access.me() OR access.role_in(it.club_id) IN ('owner', 'admin'), false) THEN
    RETURN;
  END IF;
  channel := it.id;
  tell := access.audience(it.id);
  DELETE FROM public.conversations c WHERE c.id = it.id;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Into a public channel by yourself, or anyone from the club into a channel you are in. That is the only way into a
-- private one.
CREATE FUNCTION access.add_to_channel(the_channel text, person text) RETURNS TABLE (channel text, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.conversations := access.lock_channel(the_channel);
  joins_alone boolean := person = access.me() AND it.kind = 'public' AND access.in_club(it.club_id);
BEGIN
  IF it.id IS NULL OR NOT (joins_alone OR access.in_conversation(it.id)) THEN
    RETURN;
  END IF;
  -- Under the club's lock, so nobody is added while they are being removed from the club.
  IF NOT EXISTS (SELECT FROM public.club_members m WHERE m.club_id = it.club_id AND m.profile_id = person) THEN
    RETURN;
  END IF;
  -- After the channel, unlike everywhere else. Nobody holds a profile while waiting for a channel of a club without
  -- also holding that club, and the club is ours.
  PERFORM FROM public.profiles p WHERE p.id = person FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT FROM public.conversation_members m WHERE m.conversation_id = it.id AND m.profile_id = person) THEN
    IF access.room_for(person) < 1 THEN
      refusal := CASE WHEN person = access.me() THEN 'too-many-channels' ELSE 'person-has-too-many' END;
      RETURN NEXT;
      RETURN;
    END IF;
    INSERT INTO public.conversation_members (conversation_id, profile_id) VALUES (it.id, person);
  END IF;
  channel := it.id;
  tell := access.audience(it.id);
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Yourself, or someone else as the owner or an admin who is in the channel. Admins can't take out the owner or each
-- other.
CREATE FUNCTION access.remove_from_channel(the_channel text, person text)
  RETURNS TABLE (channel text, refusal text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.conversations := access.lock_channel(the_channel);
  my_role public.club_role;
  their_role public.club_role;
BEGIN
  IF it.id IS NULL OR NOT access.in_conversation(it.id) THEN
    RETURN;
  END IF;
  IF person <> access.me() THEN
    my_role := access.role_in(it.club_id);
    SELECT m.role INTO their_role FROM public.club_members m WHERE m.club_id = it.club_id AND m.profile_id = person;
    IF NOT coalesce(my_role = 'owner' OR (my_role = 'admin' AND their_role = 'member'), false) THEN
      RETURN;
    END IF;
  END IF;
  tell := access.audience(it.id) || person;
  DELETE FROM public.conversation_members m WHERE m.conversation_id = it.id AND m.profile_id = person;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  channel := it.id;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Which of the channels mentioned in a conversation are private ones of the same club that the user isn't in. A
-- mention of one shows a lock and no name, and any other unknown channel is a deleted one.
CREATE FUNCTION access.hidden_channels(conversation text, mentioned text[]) RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.id FROM public.conversations c
      WHERE c.id = ANY(mentioned) AND c.kind = 'private' AND NOT access.in_conversation(c.id)
        AND access.in_conversation(conversation)
        AND c.club_id = (SELECT here.club_id FROM public.conversations here WHERE here.id = conversation);
  END;
--> statement-breakpoint
-- The outbox, up to `most` people at a time, because Ably cuts off that many in one request. The rows stay locked until
-- the caller's transaction ends, as before.
CREATE FUNCTION access.next_revocations(skip text[], most integer) RETURNS TABLE (id text, profile_id text)
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT j.id, j.profile_id FROM public.realtime_jobs j
      WHERE j.done_at IS NULL AND j.kind = 'revoke' AND j.id <> ALL(skip)
      ORDER BY j.attempts, j.created_at LIMIT least(most, 100)
      FOR UPDATE SKIP LOCKED;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.after_leaving(), access.room_for(text), access.audience(text), access.lock_channel(text),
  access.name_taken(text, text, text), access.create_channel(text, text, text, boolean),
  access.edit_channel(text, text, text), access.delete_channel(text), access.add_to_channel(text, text),
  access.remove_from_channel(text, text), access.hidden_channels(text, text[]),
  access.next_revocations(text[], integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.create_channel(text, text, text, boolean), access.edit_channel(text, text, text),
  access.delete_channel(text), access.add_to_channel(text, text), access.remove_from_channel(text, text),
  access.hidden_channels(text, text[]), access.next_revocations(text[], integer) TO usuals_app;
