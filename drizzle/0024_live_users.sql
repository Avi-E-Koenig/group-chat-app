CREATE TABLE "live_users" (
	"month" date NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "live_users_month_user_id_pk" PRIMARY KEY("month","user_id")
);

--> statement-breakpoint
ALTER TABLE live_users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- How many people Ably has counted this month. December's 522 were there before we counted, most of them made by early
-- tests. The tests still connect as the same six people every month, from other databases than this one.
CREATE FUNCTION auth.live_users() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (
    SELECT count(*)::integer + CASE date_trunc('month', now() AT TIME ZONE 'UTC') WHEN '2026-12-01' THEN 522 ELSE 6 END
      FROM public.live_users WHERE month = date_trunc('month', now() AT TIME ZONE 'UTC')::date
  );
--> statement-breakpoint
-- Whether the user may connect: they have before this month, or fewer than `most` people have. No row when their session
-- is over. `ms_left` is what is left of the month, because Ably counts whoever is there in the next one again.
-- It runs in a transaction of its own, so newcomers take turns only for a moment, and no two of them take the last place.
CREATE FUNCTION access.claim_live(session_id text, most integer) RETURNS TABLE (has_room boolean, ms_left bigint)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  this_month date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT EXISTS (
    SELECT FROM auth.session s WHERE s.id = session_id AND s.user_id = access.me() AND s.expires_at > now()
  ) THEN
    RETURN;
  END IF;
  ms_left := extract(epoch FROM (this_month + interval '1 month') - clock_timestamp() AT TIME ZONE 'UTC') * 1000;
  has_room := EXISTS (SELECT FROM public.live_users u WHERE u.month = this_month AND u.user_id = access.me());
  IF NOT has_room THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('live-users', 0));
    -- Another tab of theirs may have been first.
    has_room := auth.live_users() < most
      OR EXISTS (SELECT FROM public.live_users u WHERE u.month = this_month AND u.user_id = access.me());
    IF has_room THEN
      INSERT INTO public.live_users (month, user_id) VALUES (this_month, access.me()) ON CONFLICT DO NOTHING;
      -- Nobody needs to know who was here in earlier months.
      DELETE FROM public.live_users u WHERE u.month < this_month;
    END IF;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.live_users(), access.claim_live(text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.live_users() TO usuals_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.claim_live(text, integer) TO usuals_app;
