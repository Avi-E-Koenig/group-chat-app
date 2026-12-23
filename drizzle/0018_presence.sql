-- As lock_live_access in 0012, with the clubs too: who is around is shown per club. New columns need a new function,
-- and the version that is still running calls the old one.
CREATE FUNCTION access.lock_live_scope(session_id text)
  RETURNS TABLE (ms_left bigint, club_ids text[], conversation_ids text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  SELECT extract(epoch FROM s.expires_at - clock_timestamp()) * 1000 INTO ms_left FROM auth.session s
    WHERE s.id = session_id AND s.user_id = access.me()
    FOR SHARE;
  IF NOT FOUND OR ms_left <= 0 THEN
    RETURN;
  END IF;
  -- Clubs before conversations, the order in which leaving a club deletes them. The other way round could deadlock.
  club_ids := ARRAY(
    SELECT cm.club_id FROM public.club_members cm WHERE cm.profile_id = access.me() ORDER BY cm.club_id FOR SHARE
  );
  conversation_ids := ARRAY(
    SELECT m.conversation_id
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    WHERE m.profile_id = access.me() AND c.club_id = ANY(club_ids) AND NOT access.is_closed(c.id)
    ORDER BY m.conversation_id
    FOR KEY SHARE OF m
  );
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Losing a club queues the cutting off as well. Until now only losing a channel did, so someone who had left every
-- channel first would have gone on seeing who is around. Once per person and transaction, as in 0009.
CREATE FUNCTION access.after_leaving_club() RETURNS trigger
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
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER after_leaving_club AFTER DELETE ON club_members
  REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION access.after_leaving_club();
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.lock_live_scope(text), access.after_leaving_club() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.lock_live_scope(text) TO usuals_app;
