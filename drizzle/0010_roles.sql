-- Locks everything that someone's way out of a club touches: the club first, then their membership, then their channels.
-- Memberships come before channels because a token request takes them in that order. Holding the channels also waits
-- for messages on their way.
CREATE FUNCTION access.lock_way_out(the_club text, people text[]) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.club_members m WHERE m.club_id = the_club AND m.profile_id = ANY(people)
    ORDER BY m.profile_id FOR UPDATE;
  PERFORM FROM public.conversations c
    WHERE c.club_id = the_club AND EXISTS (
      SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.profile_id = ANY(people)
    )
    ORDER BY c.id FOR UPDATE;
END $$;
--> statement-breakpoint
-- Yourself, unless you own the club, or someone else as the owner or an admin. Admins can't remove the owner or each
-- other. Channels, notifications and live access go with it (see after_leaving in 0009). Resetting the link belongs to
-- the same step, or they could walk back in between the two. Returns no row when not allowed or not there.
CREATE FUNCTION access.remove_from_club(the_club text, person text, reset_link boolean)
  RETURNS TABLE (club text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  my_role public.club_role;
  their_role public.club_role;
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = the_club FOR NO KEY UPDATE;
  my_role := access.role_in(the_club);
  SELECT m.role INTO their_role FROM public.club_members m WHERE m.club_id = the_club AND m.profile_id = person;
  IF NOT coalesce(
    their_role <> 'owner'
      AND (person = access.me() OR my_role = 'owner' OR (my_role = 'admin' AND their_role = 'member')), false
  ) THEN
    RETURN;
  END IF;
  PERFORM access.lock_way_out(the_club, ARRAY[person]);
  tell := ARRAY(SELECT m.profile_id FROM public.club_members m WHERE m.club_id = the_club);
  DELETE FROM public.club_members m WHERE m.club_id = the_club AND m.profile_id = person;
  -- Only for those who may reset it anyway: someone who leaves can't.
  IF reset_link AND person <> access.me() THEN
    UPDATE public.clubs SET invite_code = DEFAULT WHERE id = the_club;
  END IF;
  club := the_club;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- The owner makes someone an admin or a member again. Nobody becomes or stops being the owner.
CREATE FUNCTION access.set_role(the_club text, person text, new_role text) RETURNS TABLE (club text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = the_club FOR NO KEY UPDATE;
  IF access.role_in(the_club) IS DISTINCT FROM 'owner' OR coalesce(new_role NOT IN ('admin', 'member'), true) THEN
    RETURN;
  END IF;
  UPDATE public.club_members m SET role = new_role::public.club_role
    WHERE m.club_id = the_club AND m.profile_id = person AND m.role <> 'owner';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  club := the_club;
  tell := ARRAY(SELECT m.profile_id FROM public.club_members m WHERE m.club_id = the_club);
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- The owner, with everything in it.
CREATE FUNCTION access.delete_club(the_club text) RETURNS TABLE (club text, tell text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = the_club FOR UPDATE;
  IF access.role_in(the_club) IS DISTINCT FROM 'owner' THEN
    RETURN;
  END IF;
  tell := ARRAY(SELECT m.profile_id FROM public.club_members m WHERE m.club_id = the_club);
  PERFORM access.lock_way_out(the_club, tell);
  PERFORM FROM public.conversations c WHERE c.club_id = the_club ORDER BY c.id FOR UPDATE;
  DELETE FROM public.clubs c WHERE c.id = the_club;
  club := the_club;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- As in 0007, and now also any message for the owner and admins, in channels they are in.
CREATE OR REPLACE FUNCTION access.delete_message(message text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  club text;
  current public.messages;
BEGIN
  -- Asked before the locks as well, so that nobody waits for a message they can't see: waiting would show it exists.
  SELECT c.club_id INTO club FROM public.conversations c JOIN public.messages m ON m.conversation_id = c.id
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
    OR NOT coalesce(current.author_id = access.me() OR access.role_in(club) IN ('owner', 'admin'), false) THEN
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
-- As in 0007, but an edit only notifies people whom the text didn't mention before. Someone who left the club and came
-- back lost that notification, and an edit of something else must not bring it back.
CREATE FUNCTION access.notify_mentioned(message text, already text[]) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    INSERT INTO public.notifications (recipient_id, kind, conversation_id, message_id, seq)
      SELECT m.profile_id, 'mention', x.conversation_id, x.id, x.seq
      FROM public.messages x
      JOIN public.conversation_members m ON m.conversation_id = x.conversation_id AND m.profile_id <> x.author_id
      JOIN public.conversations c ON c.id = x.conversation_id
      JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
      WHERE x.id = message AND m.profile_id <> ALL(already)
        AND m.profile_id IN (
          SELECT token.match[1] FROM regexp_matches(x.body, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match)
        )
      ON CONFLICT DO NOTHING;
  END;
--> statement-breakpoint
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
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id) THEN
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
REVOKE ALL ON FUNCTION access.notify_mentioned(text, text[]), access.lock_way_out(text, text[]), access.remove_from_club(text, text, boolean),
  access.set_role(text, text, text), access.delete_club(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.remove_from_club(text, text, boolean), access.set_role(text, text, text),
  access.delete_club(text) TO usuals_app;
