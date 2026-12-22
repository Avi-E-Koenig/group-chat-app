ALTER TABLE "conversation_members" ADD COLUMN "last_read_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Everyone starts with everything read, so nobody's first sight of this is a wall of badges.
UPDATE conversation_members m SET last_read_seq = c.last_seq FROM conversations c WHERE c.id = m.conversation_id;
--> statement-breakpoint
-- Someone who joins starts there too, however the row gets in.
CREATE FUNCTION access.start_as_read() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.last_read_seq := coalesce((SELECT c.last_seq FROM public.conversations c WHERE c.id = NEW.conversation_id), 0);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER start_as_read BEFORE INSERT ON conversation_members
  FOR EACH ROW EXECUTE FUNCTION access.start_as_read();
--> statement-breakpoint
-- Members see each other's rows here, and how far someone has read is nobody else's business. The functions below
-- answer only for the user who asks.
REVOKE SELECT ON conversation_members FROM usuals_app;
--> statement-breakpoint
GRANT SELECT (conversation_id, profile_id, joined_at) ON conversation_members TO usuals_app;
--> statement-breakpoint
-- What the user hasn't read: in one conversation, or in all of theirs. Counting stops at 100, shown as "99+".
CREATE FUNCTION access.unread(conversation text DEFAULT NULL)
  RETURNS TABLE (conversation_id text, latest_seq integer, read_seq integer, unread integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.id, c.last_seq, m.last_read_seq, (
      SELECT count(*)::integer FROM (
        SELECT x.seq FROM public.messages x
          WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq
            AND x.author_id <> access.me() AND x.deleted_at IS NULL
          LIMIT 100
      ) counted
    )
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.profile_id = access.me() AND (conversation IS NULL OR c.id = conversation);
  END;
--> statement-breakpoint
-- The only way to move a read position: your own, forward, and never past the newest message. Returns the new
-- position, or no row when nothing moved.
CREATE FUNCTION access.mark_read(conversation text, up_to integer) RETURNS SETOF integer
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.conversation_members m SET last_read_seq = least(up_to, c.last_seq)
      FROM public.conversations c
      WHERE c.id = conversation AND m.conversation_id = c.id AND m.profile_id = access.me()
        AND access.in_conversation(conversation) AND least(up_to, c.last_seq) > m.last_read_seq
      RETURNING m.last_read_seq;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.start_as_read(), access.unread(text), access.mark_read(text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.unread(text), access.mark_read(text, integer) TO usuals_app;
--> statement-breakpoint
-- The same as in 0004, but memberships are locked against deletion only. These locks last while Ably answers, and
-- marking something as read would have to wait for that, just when a page opens.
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
    WHERE m.profile_id = access.me() AND c.club_id = ANY(my_clubs)
    ORDER BY m.conversation_id
    FOR KEY SHARE OF m
  );
  RETURN NEXT;
END $$;
