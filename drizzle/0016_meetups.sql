CREATE TABLE "meetup_going" (
	"meetup_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "meetup_going_meetup_id_profile_id_pk" PRIMARY KEY("meetup_id","profile_id")
);
--> statement-breakpoint
CREATE TABLE "meetups" (
	"id" text PRIMARY KEY DEFAULT uuidv7()::text NOT NULL,
	"conversation_id" text NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"organizer_id" text,
	"title" text NOT NULL,
	"place" text NOT NULL,
	"measure" text NOT NULL,
	"starts_local" timestamp(0) NOT NULL,
	"time_zone" text NOT NULL,
	"canceled_reason" text,
	"rev" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meetup_title_length" CHECK (length("meetups"."title") between 1 and 80),
	CONSTRAINT "meetup_place_length" CHECK (length("meetups"."place") between 1 and 80),
	CONSTRAINT "meetup_measure_length" CHECK (length("meetups"."measure") between 1 and 20),
	CONSTRAINT "meetup_reason_length" CHECK (length("meetups"."canceled_reason") between 1 and 200),
	CONSTRAINT "meetup_time_zone" CHECK ("meetups"."time_zone" = 'UTC' or "meetups"."time_zone" like '%/%')
);
--> statement-breakpoint
ALTER TABLE "meetup_going" ADD CONSTRAINT "meetup_going_meetup_id_meetups_id_fk" FOREIGN KEY ("meetup_id") REFERENCES "public"."meetups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetup_going" ADD CONSTRAINT "meetup_going_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetups" ADD CONSTRAINT "meetups_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetups" ADD CONSTRAINT "meetups_organizer_id_profiles_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meetup_going_profile_id_index" ON "meetup_going" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_current_meetup_per_channel" ON "meetups" USING btree ("conversation_id") WHERE "meetups"."is_current";--> statement-breakpoint
CREATE INDEX "meetups_conversation_id_index" ON "meetups" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "meetups_organizer_id_index" ON "meetups" USING btree ("organizer_id");--> statement-breakpoint
ALTER TABLE "meetups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meetup_going" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT ON meetups, meetup_going TO usuals_app;
--> statement-breakpoint
-- Earlier ones stay in the table and are shown to nobody.
CREATE POLICY read_current_in_conversation ON meetups FOR SELECT TO usuals_app
  USING (is_current AND access.in_conversation(conversation_id));
--> statement-breakpoint
-- Whoever can read the meet-up: the policy on meetups applies in here too.
CREATE POLICY read_with_meetup ON meetup_going FOR SELECT TO usuals_app
  USING (EXISTS (SELECT FROM meetups m WHERE m.id = meetup_id));
--> statement-breakpoint
-- Slow, because Postgres reads its files for it, so ask before taking a lock. Without this, Postgres would take
-- made-up zones like Foo/Bar+3, and browsers can't show those.
CREATE FUNCTION access.knows_zone(zone text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (SELECT FROM pg_catalog.pg_timezone_names z WHERE z.name = zone);
--> statement-breakpoint
-- Why a meet-up can't start then, or null. When the clocks go forward an hour is missing, and Postgres would silently
-- move a time in it. When they go back an hour happens twice, and Postgres takes the second.
CREATE FUNCTION access.refuse_start(starts timestamp, zone text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN CASE
    WHEN (starts AT TIME ZONE zone) AT TIME ZONE zone <> starts THEN 'no-such-time'
    WHEN starts AT TIME ZONE zone <= clock_timestamp() THEN 'in-the-past'
    WHEN starts AT TIME ZONE zone > clock_timestamp() + interval '1 year' THEN 'too-far-ahead'
  END;
--> statement-breakpoint
-- The organizer, and the owner and admins, as long as they are in the channel. Without the organizer in there it's
-- anyone in it, or nobody could free a private channel's place until the date has passed.
CREATE FUNCTION access.manages_meetup(meetup text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.meetups u JOIN public.conversations c ON c.id = u.conversation_id
      WHERE u.id = meetup AND u.is_current AND access.in_conversation(c.id)
        AND (
          u.organizer_id = access.me()
          OR access.role_in(c.club_id) IN ('owner', 'admin')
          OR NOT EXISTS (
            SELECT FROM public.conversation_members m WHERE m.conversation_id = c.id AND m.profile_id = u.organizer_id
          )
        )
  );
--> statement-breakpoint
-- The functions below answer with the meet-up as it is afterwards, or with why not, or with no row when they may not or
-- there is no such thing.
--
-- Anyone in a public or private channel, when there is no meet-up ahead. Whoever plans it is going. The channel's lock
-- means that only one of two can plan at once, and that nobody plans after being removed.
CREATE FUNCTION access.plan_meetup(
  the_channel text, new_title text, new_place text, new_measure text, starts timestamp, zone text
) RETURNS TABLE (meetup text, channel text, rev integer, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Before the lock as well: waiting for it would show that the channel exists.
  IF NOT access.in_conversation(the_channel) THEN
    RETURN;
  END IF;
  refusal := CASE WHEN NOT access.knows_zone(zone) THEN 'unknown-zone' END;
  PERFORM FROM public.conversations c WHERE c.id = the_channel AND c.kind <> 'dm' FOR UPDATE;
  IF NOT FOUND OR NOT access.in_conversation(the_channel) THEN
    refusal := NULL;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT FROM public.meetups u WHERE u.conversation_id = the_channel AND u.is_current AND u.canceled_reason IS NULL
      AND u.starts_local AT TIME ZONE u.time_zone > clock_timestamp()
  ) THEN
    refusal := 'already-planned';
  END IF;
  refusal := coalesce(refusal, access.refuse_start(starts, zone));
  IF refusal IS NULL THEN
    UPDATE public.meetups u SET is_current = false WHERE u.conversation_id = the_channel AND u.is_current;
    INSERT INTO public.meetups AS u (conversation_id, organizer_id, title, place, measure, starts_local, time_zone)
      VALUES (the_channel, access.me(), new_title, new_place, new_measure, starts, zone)
      RETURNING u.id, u.conversation_id, u.rev INTO meetup, channel, rev;
    INSERT INTO public.meetup_going (meetup_id, profile_id) VALUES (meetup, access.me());
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Locks the club, because this can depend on a role, and then the channel, as deleting a message does. Asks who they are
-- before waiting for either, because waiting would show that the meet-up exists, and again under both.
CREATE FUNCTION access.lock_meetup(the_meetup text) RETURNS public.meetups
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  club text;
  conversation text;
  current public.meetups;
BEGIN
  IF NOT access.manages_meetup(the_meetup) THEN
    RETURN NULL;
  END IF;
  SELECT c.club_id, c.id INTO club, conversation
    FROM public.conversations c JOIN public.meetups u ON u.conversation_id = c.id WHERE u.id = the_meetup;
  PERFORM FROM public.clubs k WHERE k.id = club FOR SHARE;
  PERFORM FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  IF NOT access.manages_meetup(the_meetup) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO current FROM public.meetups u WHERE u.id = the_meetup;
  RETURN current;
END $$;
--> statement-breakpoint
CREATE FUNCTION access.refuse_change(current public.meetups) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN CASE
    WHEN (current).canceled_reason IS NOT NULL THEN 'canceled'
    WHEN (current).starts_local AT TIME ZONE (current).time_zone <= clock_timestamp() THEN 'already-started'
  END;
--> statement-breakpoint
-- Everyone who was going still is.
CREATE FUNCTION access.edit_meetup(
  the_meetup text, new_title text, new_place text, new_measure text, starts timestamp, zone text
) RETURNS TABLE (meetup text, channel text, rev integer, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  is_known boolean;
  current public.meetups;
BEGIN
  IF NOT access.manages_meetup(the_meetup) THEN
    RETURN;
  END IF;
  is_known := access.knows_zone(zone);
  current := access.lock_meetup(the_meetup);
  IF current.id IS NULL THEN
    RETURN;
  END IF;
  refusal := access.refuse_change(current);
  IF refusal IS NULL AND (starts, zone) IS DISTINCT FROM (current.starts_local, current.time_zone) THEN
    refusal := CASE WHEN is_known THEN access.refuse_start(starts, zone) ELSE 'unknown-zone' END;
  END IF;
  IF refusal IS NULL THEN
    UPDATE public.meetups u
      SET title = new_title, place = new_place, measure = new_measure, starts_local = starts, time_zone = zone,
        rev = u.rev + 1
      WHERE u.id = current.id
        AND (u.title, u.place, u.measure, u.starts_local, u.time_zone)
          IS DISTINCT FROM (new_title, new_place, new_measure, starts, zone);
    SELECT u.id, u.conversation_id, u.rev INTO meetup, channel, rev FROM public.meetups u WHERE u.id = the_meetup;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- It stays, with the reason, until someone plans the next one.
CREATE FUNCTION access.cancel_meetup(the_meetup text, reason text)
  RETURNS TABLE (meetup text, channel text, rev integer, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.meetups := access.lock_meetup(the_meetup);
BEGIN
  IF current.id IS NULL THEN
    RETURN;
  END IF;
  refusal := access.refuse_change(current);
  IF refusal IS NULL THEN
    UPDATE public.meetups u SET canceled_reason = reason, rev = u.rev + 1 WHERE u.id = current.id
      RETURNING u.id, u.conversation_id, u.rev INTO meetup, channel, rev;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- As in 0012, and they are no longer going to what hasn't started yet. Who went stays as it was.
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
REVOKE ALL ON FUNCTION access.knows_zone(text), access.refuse_start(timestamp, text), access.manages_meetup(text),
  access.plan_meetup(text, text, text, text, timestamp, text), access.lock_meetup(text),
  access.refuse_change(public.meetups), access.edit_meetup(text, text, text, text, timestamp, text),
  access.cancel_meetup(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.plan_meetup(text, text, text, text, timestamp, text),
  access.edit_meetup(text, text, text, text, timestamp, text), access.cancel_meetup(text, text) TO usuals_app;
