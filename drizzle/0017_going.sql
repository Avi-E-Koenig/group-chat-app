ALTER TYPE "public"."notification_kind" ADD VALUE 'meetup_changed';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'meetup_canceled';--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "message_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "seq" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "meetup_id" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "seen_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_meetup_id_meetups_id_fk" FOREIGN KEY ("meetup_id") REFERENCES "public"."meetups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_meetup_id_index" ON "notifications" USING btree ("meetup_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_id_meetup_id_unique" UNIQUE("recipient_id","meetup_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "one_source" CHECK (num_nonnulls("notifications"."message_id", "notifications"."meetup_id") = 1);--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "messages_have_a_seq" CHECK (("notifications"."message_id" is null) = ("notifications"."seq" is null));
--> statement-breakpoint
-- Tells everyone who is going about a change, except whoever made it. A second change renews what they already have.
-- The new kinds can't be used in the transaction that adds them, so they are only named in functions that are read
-- when they run. The app can't call this one. It runs under the channel's lock, and takes the time there, so a later
-- change always has a later time.
CREATE FUNCTION access.notify_going(the_meetup text, what text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.notifications AS n (recipient_id, kind, conversation_id, meetup_id, created_at)
    SELECT w.profile_id, what::public.notification_kind, u.conversation_id, u.id, clock_timestamp()
      FROM public.meetup_going w JOIN public.meetups u ON u.id = w.meetup_id
      WHERE u.id = the_meetup AND w.profile_id <> access.me()
      ORDER BY w.profile_id
    ON CONFLICT (recipient_id, meetup_id) DO UPDATE
      SET kind = excluded.kind, created_at = excluded.created_at, seen_at = NULL;
END $$;
--> statement-breakpoint
-- Whether the user is going, until it starts. Under the channel's lock, so it can't be overtaken by a removal, a
-- cancellation or another plan. Answers like the functions in 0016.
CREATE FUNCTION access.set_going(the_meetup text, is_going boolean)
  RETURNS TABLE (meetup text, channel text, rev integer, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  conversation text;
  current public.meetups;
BEGIN
  -- Before the lock as well: waiting for it would show that the meet-up exists.
  SELECT u.conversation_id INTO conversation FROM public.meetups u
    WHERE u.id = the_meetup AND u.is_current AND access.in_conversation(u.conversation_id);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  SELECT * INTO current FROM public.meetups u WHERE u.id = the_meetup AND u.is_current;
  IF NOT FOUND OR NOT access.in_conversation(conversation) THEN
    RETURN;
  END IF;
  refusal := access.refuse_change(current);
  IF refusal IS NULL THEN
    IF is_going THEN
      INSERT INTO public.meetup_going (meetup_id, profile_id) VALUES (the_meetup, access.me()) ON CONFLICT DO NOTHING;
    ELSE
      DELETE FROM public.meetup_going w WHERE w.meetup_id = the_meetup AND w.profile_id = access.me();
    END IF;
    IF FOUND THEN
      UPDATE public.meetups u SET rev = u.rev + 1 WHERE u.id = the_meetup;
    END IF;
    SELECT u.id, u.conversation_id, u.rev INTO meetup, channel, rev FROM public.meetups u WHERE u.id = the_meetup;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- They have the channel in front of them, where the row shows what changed. Also for one that has been replaced since.
-- Only up to the change they were shown: a newer one may have come while they were telling us.
CREATE FUNCTION access.see_meetups(the_channel text, up_to timestamptz) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.notifications n SET seen_at = clock_timestamp()
      WHERE n.recipient_id = access.me() AND n.conversation_id = the_channel AND n.meetup_id IS NOT NULL
        AND n.created_at <= up_to AND n.seen_at IS NULL AND access.in_conversation(the_channel);
  END;
--> statement-breakpoint
-- As in 0016, and it tells those going about another time or place. A corrected title or measure isn't news.
CREATE OR REPLACE FUNCTION access.edit_meetup(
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
    IF (new_place, starts, zone) IS DISTINCT FROM (current.place, current.starts_local, current.time_zone) THEN
      PERFORM access.notify_going(the_meetup, 'meetup_changed');
    END IF;
    SELECT u.id, u.conversation_id, u.rev INTO meetup, channel, rev FROM public.meetups u WHERE u.id = the_meetup;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- As in 0016, and it tells those going.
CREATE OR REPLACE FUNCTION access.cancel_meetup(the_meetup text, reason text)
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
    PERFORM access.notify_going(the_meetup, 'meetup_canceled');
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.notify_going(text, text), access.set_going(text, boolean), access.see_meetups(text, timestamptz)
  FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.set_going(text, boolean), access.see_meetups(text, timestamptz) TO usuals_app;
