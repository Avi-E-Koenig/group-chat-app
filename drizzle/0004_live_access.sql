-- What a live token may contain, locked until the token exists (ADR 0007). Signing out or losing a membership has to
-- wait for these locks, so every token is either issued before that and covered by its revocation, or issued after
-- it without the access. Returns no row when the session is over.
CREATE FUNCTION access.lock_live_access(session_id text) RETURNS TABLE (expires_at timestamptz, conversation_ids text[])
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  SELECT s.expires_at INTO expires_at FROM auth.session s
    WHERE s.id = session_id AND s.user_id = access.me() AND s.expires_at > clock_timestamp()
    FOR SHARE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  conversation_ids := ARRAY(
    SELECT m.conversation_id
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.profile_id = access.me()
    ORDER BY m.conversation_id
    FOR SHARE OF m, cm
  );
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- The outbox, one job at a time. The row stays locked until the caller's transaction ends, so two workers never do
-- the same job, and a crash leaves it for the next one. Jobs that keep failing go to the back.
CREATE FUNCTION access.next_revocation() RETURNS TABLE (id text, profile_id text)
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT j.id, j.profile_id FROM public.realtime_jobs j
      WHERE j.done_at IS NULL AND j.kind = 'revoke'
      ORDER BY j.attempts, j.created_at LIMIT 1
      FOR UPDATE SKIP LOCKED;
  END;
--> statement-breakpoint
CREATE FUNCTION access.finish_revocation(job_id text, error text) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.realtime_jobs SET
      attempts = attempts + 1,
      last_error = error,
      done_at = CASE WHEN error IS NULL THEN now() END
    WHERE id = job_id AND done_at IS NULL AND kind = 'revoke';
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.lock_live_access(text), access.next_revocation(), access.finish_revocation(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.lock_live_access(text), access.next_revocation(), access.finish_revocation(text, text) TO usuals_app;
