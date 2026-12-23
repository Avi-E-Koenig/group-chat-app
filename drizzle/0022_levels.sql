CREATE TYPE "public"."channel_level" AS ENUM('mentions', 'muted');--> statement-breakpoint
CREATE TABLE "channel_levels" (
	"profile_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"level" "channel_level" NOT NULL,
	CONSTRAINT "channel_levels_profile_id_conversation_id_pk" PRIMARY KEY("profile_id","conversation_id")
);
--> statement-breakpoint
CREATE TABLE "club_mutes" (
	"profile_id" text NOT NULL,
	"club_id" text NOT NULL,
	CONSTRAINT "club_mutes_profile_id_club_id_pk" PRIMARY KEY("profile_id","club_id")
);
--> statement-breakpoint
CREATE TABLE "quiet_hours" (
	"profile_id" text PRIMARY KEY NOT NULL,
	"starts" time(0) NOT NULL,
	"ends" time(0) NOT NULL,
	"time_zone" text NOT NULL,
	CONSTRAINT "quiet_hours_have_a_length" CHECK ("quiet_hours"."starts" <> "quiet_hours"."ends"),
	CONSTRAINT "quiet_hours_time_zone" CHECK ("quiet_hours"."time_zone" = 'UTC' or "quiet_hours"."time_zone" like '%/%')
);
--> statement-breakpoint
ALTER TABLE "channel_levels" ADD CONSTRAINT "channel_levels_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_levels" ADD CONSTRAINT "channel_levels_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_mutes" ADD CONSTRAINT "club_mutes_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_mutes" ADD CONSTRAINT "club_mutes_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiet_hours" ADD CONSTRAINT "quiet_hours_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_levels_conversation_id_index" ON "channel_levels" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "club_mutes_club_id_index" ON "club_mutes" USING btree ("club_id");
--> statement-breakpoint
ALTER TABLE channel_levels ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_mutes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE quiet_hours ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT ON channel_levels, club_mutes, quiet_hours TO usuals_app;
--> statement-breakpoint
-- Only their own. What someone has muted, and when they sleep, is nobody else's business.
CREATE POLICY read_own ON channel_levels FOR SELECT TO usuals_app
  USING (profile_id = access.me() AND access.in_conversation(conversation_id));
--> statement-breakpoint
CREATE POLICY read_own ON club_mutes FOR SELECT TO usuals_app
  USING (profile_id = access.me() AND access.in_club(club_id));
--> statement-breakpoint
CREATE POLICY read_own ON quiet_hours FOR SELECT TO usuals_app USING (profile_id = access.me());
--> statement-breakpoint
-- The functions that change a setting answer with whose it is, or with null when they may not or there is no such thing.
--
-- "Everything" takes the row away. A direct message has no "mentions".
CREATE FUNCTION access.set_level(the_conversation text, new_level text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Before the lock as well: waiting for it would show that the conversation exists.
  IF NOT access.in_conversation(the_conversation) THEN
    RETURN NULL;
  END IF;
  -- Holds up a removal, which would otherwise miss the new row.
  PERFORM FROM public.conversations c
    WHERE c.id = the_conversation
      AND (new_level IN ('everything', 'muted') OR (new_level = 'mentions' AND c.kind <> 'dm'))
    FOR SHARE;
  IF NOT FOUND OR NOT access.in_conversation(the_conversation) THEN
    RETURN NULL;
  END IF;
  IF new_level = 'everything' THEN
    DELETE FROM public.channel_levels l WHERE l.profile_id = access.me() AND l.conversation_id = the_conversation;
  ELSE
    INSERT INTO public.channel_levels (profile_id, conversation_id, level)
      VALUES (access.me(), the_conversation, new_level::public.channel_level)
      ON CONFLICT (profile_id, conversation_id) DO UPDATE SET level = excluded.level;
  END IF;
  RETURN access.me();
END $$;
--> statement-breakpoint
-- Locks the club before the membership, the order in which deleting a club takes them.
CREATE FUNCTION access.set_club_mute(the_club text, is_on boolean) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT access.in_club(the_club) THEN
    RETURN NULL;
  END IF;
  PERFORM FROM public.clubs c WHERE c.id = the_club FOR KEY SHARE;
  PERFORM FROM public.club_members m WHERE m.club_id = the_club AND m.profile_id = access.me() FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF is_on THEN
    INSERT INTO public.club_mutes (profile_id, club_id) VALUES (access.me(), the_club) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.club_mutes k WHERE k.profile_id = access.me() AND k.club_id = the_club;
  END IF;
  RETURN access.me();
END $$;
--> statement-breakpoint
-- Without a start there are none any more.
CREATE FUNCTION access.set_quiet_hours(new_starts time, new_ends time, zone text) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF access.me() IS NULL THEN
    RETURN NULL;
  END IF;
  IF new_starts IS NULL THEN
    DELETE FROM public.quiet_hours q WHERE q.profile_id = access.me();
    RETURN access.me();
  END IF;
  IF NOT coalesce(new_starts <> new_ends AND access.knows_zone(zone), false) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.quiet_hours (profile_id, starts, ends, time_zone)
    VALUES (access.me(), new_starts, new_ends, zone)
    ON CONFLICT (profile_id) DO UPDATE
      SET starts = excluded.starts, ends = excluded.ends, time_zone = excluded.time_zone;
  RETURN access.me();
END $$;
--> statement-breakpoint
-- The moment a clock says this for the first time. One that the clocks skip moves forward by as much as they do, and
-- that is an hour nearly everywhere. Whatever they do that day, the offset of the day before or of the day after holds.
CREATE FUNCTION access.first_moment(wanted timestamp, zone text) RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (
    SELECT coalesce(min(c.at) FILTER (WHERE c.at AT TIME ZONE zone = wanted), min(c.at) FILTER (WHERE c.days < 0))
    FROM (
      SELECT near.days, (wanted - (near.at AT TIME ZONE zone - near.at AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC' AS at
      FROM (
        SELECT days, (wanted AT TIME ZONE 'UTC') + days * interval '24 hours' AS at FROM unnest(ARRAY[-1, 1]) days
      ) near
    ) c
  );
--> statement-breakpoint
-- When the quiet hours end that are on at a moment. Null when none are. lib/domain/notify.ts does the same.
CREATE FUNCTION access.quiet_end(starts time, ends time, zone text, at timestamptz) RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (
    SELECT max(w.closes)
    FROM (
      SELECT access.first_moment(day.date + starts, zone) AS opens,
        access.first_moment(day.date + CASE WHEN ends <= starts THEN 1 ELSE 0 END + ends, zone) AS closes
      FROM (SELECT (at AT TIME ZONE zone)::date + n AS date FROM unnest(ARRAY[-1, 0, 1]) n) day
    ) w
    WHERE w.opens <= at AND at < w.closes
  );
--> statement-breakpoint
-- All that others learn: until when someone from their clubs is quiet, and only while it lasts. No quiet hours, not now
-- and nobody they know all look the same.
CREATE FUNCTION access.quiet_until(person text) RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (
    SELECT access.quiet_end(q.starts, q.ends, q.time_zone, clock_timestamp()) FROM public.quiet_hours q
      WHERE q.profile_id = person AND access.shares_club_with(person)
  );
--> statement-breakpoint
-- By itself or with its club, which has no say over direct messages. The app can't ask this about others.
CREATE FUNCTION access.has_muted(person text, conversation text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.channel_levels l
      WHERE l.profile_id = person AND l.conversation_id = conversation AND l.level = 'muted'
  ) OR EXISTS (
    SELECT FROM public.club_mutes k JOIN public.conversations c ON c.club_id = k.club_id
      WHERE k.profile_id = person AND c.id = conversation AND c.kind <> 'dm'
  );
--> statement-breakpoint
-- As in 0019, and the channel's level goes too. Coming back starts at "everything".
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
  DELETE FROM public.thread_members t USING gone g
    WHERE t.profile_id = g.profile_id AND t.conversation_id = g.conversation_id;
  DELETE FROM public.channel_levels l USING gone g
    WHERE l.profile_id = g.profile_id AND l.conversation_id = g.conversation_id;
  WITH dropped AS (
    DELETE FROM public.meetup_going w USING gone g, public.meetups u
      WHERE w.meetup_id = u.id AND w.profile_id = g.profile_id AND u.conversation_id = g.conversation_id
        AND u.starts_local AT TIME ZONE u.time_zone > clock_timestamp()
      RETURNING w.meetup_id
  )
  UPDATE public.meetups u SET rev = u.rev + 1 WHERE u.id IN (SELECT d.meetup_id FROM dropped d);
  DELETE FROM public.conversations c USING (SELECT DISTINCT g.conversation_id FROM gone g) g
    WHERE c.id = g.conversation_id AND c.kind IN ('private', 'dm')
      AND NOT EXISTS (SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- As in 0018, and the club is no longer muted.
CREATE OR REPLACE FUNCTION access.after_leaving_club() RETURNS trigger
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
  DELETE FROM public.club_mutes k USING gone g WHERE k.profile_id = g.profile_id AND k.club_id = g.club_id;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- As in 0020, and a reply is no news to those who muted the channel. Mentions still are.
CREATE OR REPLACE FUNCTION access.send_message(conversation text, client_id uuid, content text, parent text)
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
-- As in 0020, with the same exception for a mention that goes.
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
REVOKE ALL ON FUNCTION access.set_level(text, text), access.set_club_mute(text, boolean),
  access.set_quiet_hours(time, time, text), access.first_moment(timestamp, text),
  access.quiet_end(time, time, text, timestamptz), access.quiet_until(text), access.has_muted(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.set_level(text, text), access.set_club_mute(text, boolean),
  access.set_quiet_hours(time, time, text), access.quiet_until(text) TO usuals_app;
