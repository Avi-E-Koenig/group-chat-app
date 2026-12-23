CREATE TABLE "attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"uploader_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"message_id" text,
	"position" integer,
	"description" text,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"full_type" text NOT NULL,
	"full_bytes" integer NOT NULL,
	"full_key" text NOT NULL,
	"preview_type" text NOT NULL,
	"preview_bytes" integer NOT NULL,
	"preview_key" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachments_message_id_position_unique" UNIQUE("message_id","position"),
	CONSTRAINT "sent_photos_have_a_position" CHECK (("attachments"."message_id" is null) = ("attachments"."position" is null)),
	CONSTRAINT "photo_position" CHECK ("attachments"."position" between 0 and 3),
	CONSTRAINT "photo_description_length" CHECK (length("attachments"."description") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "photo_days" (
	"profile_id" text NOT NULL,
	"day" date NOT NULL,
	"photos" integer DEFAULT 0 NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"traffic" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "photo_days_profile_id_day_pk" PRIMARY KEY("profile_id","day")
);
--> statement-breakpoint
CREATE TABLE "storage_jobs" (
	"id" text PRIMARY KEY DEFAULT uuidv7()::text NOT NULL,
	"key" text NOT NULL,
	"bytes" integer NOT NULL,
	"due_at" timestamp (3) with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"writable_until" timestamp (3) with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "storage_traffic" (
	"month" date PRIMARY KEY NOT NULL,
	"bytes" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"id" text PRIMARY KEY DEFAULT uuidv7()::text NOT NULL,
	"uploader_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"full_type" text NOT NULL,
	"full_bytes" integer NOT NULL,
	"incoming_full_key" text NOT NULL,
	"full_key" text,
	"preview_type" text NOT NULL,
	"preview_bytes" integer NOT NULL,
	"incoming_preview_key" text NOT NULL,
	"preview_key" text,
	"claimed_at" timestamp (3) with time zone,
	"claims" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "full_type" CHECK ("uploads"."full_type" in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
	CONSTRAINT "full_bytes" CHECK ("uploads"."full_bytes" between 1 and 10485760),
	CONSTRAINT "preview_type" CHECK ("uploads"."preview_type" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "preview_bytes" CHECK ("uploads"."preview_bytes" between 1 and 3145728)
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploader_id_profiles_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "message_in_same_conversation" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messages"("conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_days" ADD CONSTRAINT "photo_days_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_uploader_id_profiles_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachments_conversation_id_message_id_index" ON "attachments" USING btree ("conversation_id","message_id");--> statement-breakpoint
CREATE INDEX "attachments_uploader_id_index" ON "attachments" USING btree ("uploader_id");--> statement-breakpoint
CREATE INDEX "unsent_attachments" ON "attachments" USING btree ("created_at") WHERE "attachments"."message_id" is null;--> statement-breakpoint
CREATE INDEX "storage_jobs_due_at_index" ON "storage_jobs" USING btree ("due_at");--> statement-breakpoint
CREATE INDEX "uploads_uploader_id_index" ON "uploads" USING btree ("uploader_id");--> statement-breakpoint
CREATE INDEX "uploads_conversation_id_index" ON "uploads" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "uploads_created_at_index" ON "uploads" USING btree ("created_at");
--> statement-breakpoint
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE storage_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE photo_days ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE storage_traffic ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Not the keys: a link to a file only comes from photo_links, which counts it. The other tables stay out of reach.
GRANT SELECT (id, uploader_id, conversation_id, message_id, position, description, width, height, full_type, created_at)
  ON attachments TO usuals_app;
--> statement-breakpoint
-- With its message, or for its uploader until it is sent. Deleting a message removes its photos, and the check on
-- deleted_at is there in case something else ever blanks one.
CREATE POLICY read_with_message ON attachments FOR SELECT TO usuals_app USING (
  CASE WHEN message_id IS NULL THEN uploader_id = access.me() AND access.in_conversation(conversation_id)
    ELSE EXISTS (SELECT FROM messages m WHERE m.id = message_id AND m.deleted_at IS NULL) END
);
--> statement-breakpoint
-- The files of an upload that ends. The browser's links last five minutes, but an upload that began in time may finish
-- later, so what it may write to is deleted once now and once an hour after it was asked for. A checked photo keeps its
-- copies: its attachment has the same id.
CREATE FUNCTION access.after_upload() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.storage_jobs (key, bytes, writable_until) VALUES
    (OLD.incoming_full_key, OLD.full_bytes, OLD.created_at + interval '1 hour'),
    (OLD.incoming_preview_key, OLD.preview_bytes, OLD.created_at + interval '1 hour');
  IF OLD.full_key IS NOT NULL AND NOT EXISTS (SELECT FROM public.attachments a WHERE a.id = OLD.id) THEN
    PERFORM access.drop_copies(OLD);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Our own server may still be copying, if it was slow or was cut off. It gives up long before ten minutes.
CREATE FUNCTION access.drop_copies(upload public.uploads) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    INSERT INTO public.storage_jobs (key, bytes, writable_until) VALUES
      ((upload).full_key, (upload).full_bytes, now() + interval '10 minutes'),
      ((upload).preview_key, (upload).preview_bytes, now() + interval '10 minutes');
  END;
--> statement-breakpoint
CREATE TRIGGER after_upload AFTER DELETE ON uploads FOR EACH ROW EXECUTE FUNCTION access.after_upload();
--> statement-breakpoint
CREATE FUNCTION access.after_attachment() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.storage_jobs (key, bytes)
    VALUES (OLD.full_key, OLD.full_bytes), (OLD.preview_key, OLD.preview_bytes);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER after_attachment AFTER DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION access.after_attachment();
--> statement-breakpoint
-- Everything that is stored or may be soon: both versions of every photo, twice while it is on its way, and what waits
-- to be deleted. Added up instead of counted along, so it can't drift.
CREATE FUNCTION access.stored_bytes() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (SELECT coalesce(sum(2 * (u.full_bytes + u.preview_bytes)), 0) FROM public.uploads u)
    + (SELECT coalesce(sum(a.full_bytes + a.preview_bytes), 0) FROM public.attachments a)
    + (SELECT coalesce(sum(j.bytes), 0) FROM public.storage_jobs j);
--> statement-breakpoint
-- Counts traffic before it happens, for the user and for everyone. Null when there is room for it, or else why not, and
-- then nothing is counted. Neon's free plan has 5 GB a month, shared with the database, and suspends the database above
-- that, so photos stop at 3 GB. The 200 MB a day keep one person from using that up. Call it last: the second row is
-- everyone's.
CREATE FUNCTION access.take_traffic(amount bigint) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  INSERT INTO public.photo_days AS d (profile_id, day, traffic)
    SELECT access.me(), today, amount WHERE amount <= 209715200
    ON CONFLICT (profile_id, day) DO UPDATE SET traffic = d.traffic + excluded.traffic
      WHERE d.traffic + excluded.traffic <= 209715200;
  IF NOT FOUND THEN
    RETURN 'photos-seen-today';
  END IF;
  INSERT INTO public.storage_traffic AS t (month, bytes)
    VALUES (date_trunc('month', today)::date, amount)
    ON CONFLICT (month) DO UPDATE SET bytes = t.bytes + excluded.bytes
      WHERE t.bytes + excluded.bytes <= 3000000000;
  IF NOT FOUND THEN
    UPDATE public.photo_days d SET traffic = d.traffic - amount WHERE d.profile_id = access.me() AND d.day = today;
    RETURN 'photos-paused';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- The first step of adding a photo: a place for both versions. Returns no row for someone who can't write there, as for
-- a conversation that doesn't exist. What they ask for counts, whether it arrives or not.
CREATE FUNCTION access.plan_upload(
  the_conversation text, the_full_type text, the_full_bytes integer, the_preview_type text, the_preview_bytes integer
) RETURNS TABLE (upload text, full_key text, preview_key text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  amount integer := the_full_bytes + the_preview_bytes;
BEGIN
  -- Before the lock as well: waiting for it would show that the conversation exists.
  IF NOT access.in_conversation(the_conversation) THEN
    RETURN;
  END IF;
  -- Holds up a removal, and not other uploads.
  PERFORM FROM public.conversations c WHERE c.id = the_conversation FOR KEY SHARE;
  IF NOT access.in_conversation(the_conversation) OR access.is_closed(the_conversation) THEN
    RETURN;
  END IF;

  -- One at a time, or several at once would all see room for one more. Neon's free plan stores 5 GB.
  PERFORM pg_advisory_xact_lock(hashtext('storage'));
  refusal := CASE
    WHEN access.stored_bytes() + 2 * amount > 4000000000 THEN 'photos-full'
    WHEN EXISTS (
      SELECT FROM public.storage_traffic t
        WHERE t.month = date_trunc('month', now() AT TIME ZONE 'UTC')::date AND t.bytes + amount > 3000000000
    ) THEN 'photos-paused'
    -- Checking it would be refused.
    WHEN EXISTS (
      SELECT FROM public.photo_days d
        WHERE d.profile_id = access.me() AND d.day = (now() AT TIME ZONE 'UTC')::date AND d.traffic + amount > 209715200
    ) THEN 'photos-seen-today'
  END;
  IF refusal IS NULL THEN
    INSERT INTO public.photo_days AS d (profile_id, day, photos, bytes)
      VALUES (access.me(), (now() AT TIME ZONE 'UTC')::date, 1, amount)
      ON CONFLICT (profile_id, day) DO UPDATE SET photos = d.photos + 1, bytes = d.bytes + excluded.bytes
        WHERE d.photos < 40 AND d.bytes + excluded.bytes <= 41943040;
    IF NOT FOUND THEN
      refusal := 'photos-today';
    END IF;
  END IF;
  IF refusal IS NULL THEN
    INSERT INTO public.uploads AS u (
      uploader_id, conversation_id, full_type, full_bytes, incoming_full_key, preview_type, preview_bytes, incoming_preview_key
    ) VALUES (
      access.me(), the_conversation, the_full_type, the_full_bytes, 'incoming/' || gen_random_uuid(),
      the_preview_type, the_preview_bytes, 'incoming/' || gen_random_uuid()
    ) RETURNING u.id, u.incoming_full_key, u.incoming_preview_key INTO upload, full_key, preview_key;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- The user's own upload, locked, while they can still write in its conversation. Null otherwise.
CREATE FUNCTION access.lock_upload(the_upload text) RETURNS public.uploads
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.uploads;
BEGIN
  PERFORM FROM public.conversations c WHERE c.id = (
    SELECT u.conversation_id FROM public.uploads u WHERE u.id = the_upload AND u.uploader_id = access.me()
  ) FOR KEY SHARE;
  SELECT * INTO it FROM public.uploads u WHERE u.id = the_upload AND u.uploader_id = access.me() FOR UPDATE;
  IF FOUND AND access.in_conversation(it.conversation_id) AND NOT access.is_closed(it.conversation_id) THEN
    RETURN it;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Before the copying. For two minutes nobody else may, and then someone may try again, so a crash doesn't block the
-- upload. Each attempt has keys of its own: a copy from an earlier one that arrives late can't replace a checked file.
-- `photo` is set when there is nothing left to do. An upload is over an hour after it was asked for, or after five
-- attempts. Reading both files to check them counts as traffic.
CREATE FUNCTION access.claim_upload(the_upload text) RETURNS TABLE (
  photo text, refusal text, incoming_full_key text, incoming_preview_key text, full_key text, preview_key text,
  full_type text, preview_type text, full_bytes integer, preview_bytes integer
)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.uploads := access.lock_upload(the_upload);
BEGIN
  IF it.id IS NULL THEN
    SELECT a.id INTO photo FROM public.attachments a
      WHERE a.id = the_upload AND a.uploader_id = access.me() AND access.in_conversation(a.conversation_id);
    IF FOUND THEN
      RETURN NEXT;
    END IF;
    RETURN;
  END IF;
  IF it.created_at < now() - interval '1 hour' THEN
    RETURN;
  END IF;
  IF it.claimed_at > now() - interval '2 minutes' THEN
    refusal := 'being-checked';
    RETURN NEXT;
    RETURN;
  END IF;
  IF it.claims >= 5 THEN
    DELETE FROM public.uploads u WHERE u.id = it.id;
    RETURN;
  END IF;
  IF it.full_key IS NOT NULL THEN
    -- The earlier copies wait to be deleted, so the new ones need room of their own. As in plan_upload.
    PERFORM pg_advisory_xact_lock(hashtext('storage'));
    IF access.stored_bytes() + it.full_bytes + it.preview_bytes > 4000000000 THEN
      refusal := 'photos-full';
    END IF;
  END IF;
  IF refusal IS NULL THEN
    refusal := access.take_traffic(it.full_bytes + it.preview_bytes);
  END IF;
  IF refusal IS NULL THEN
    IF it.full_key IS NOT NULL THEN
      PERFORM access.drop_copies(it);
    END IF;
    UPDATE public.uploads u SET claimed_at = now(), claims = u.claims + 1,
        full_key = 'c/' || it.conversation_id || '/' || gen_random_uuid(),
        preview_key = 'c/' || it.conversation_id || '/' || gen_random_uuid()
      WHERE u.id = it.id RETURNING * INTO it;
    incoming_full_key := it.incoming_full_key;
    incoming_preview_key := it.incoming_preview_key;
    full_key := it.full_key;
    preview_key := it.preview_key;
    full_type := it.full_type;
    preview_type := it.preview_type;
    full_bytes := it.full_bytes;
    preview_bytes := it.preview_bytes;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- After an attempt that made no photo. Whoever has the claim ends it, for another try or, if the files were wrong, for
-- good. Without the right to write there any more, it is over as well.
CREATE FUNCTION access.give_up_upload(the_upload text, claim text, may_retry boolean) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.uploads u SET claimed_at = NULL
      WHERE may_retry AND u.id = the_upload AND u.uploader_id = access.me() AND u.full_key = claim;
    DELETE FROM public.uploads u
      WHERE NOT may_retry AND u.id = the_upload AND u.uploader_id = access.me() AND u.full_key = claim;
  END;
--> statement-breakpoint
-- The copies are checked, so the upload becomes a photo. `claim` is the attempt's full_key. No row, and the copies go
-- again, for someone who was removed meanwhile.
CREATE FUNCTION access.finish_upload(the_upload text, claim text, the_width integer, the_height integer)
  RETURNS TABLE (photo text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.uploads := access.lock_upload(the_upload);
BEGIN
  IF it.id IS NULL THEN
    PERFORM access.give_up_upload(the_upload, claim, false);
    RETURN;
  END IF;
  IF it.full_key IS DISTINCT FROM claim THEN
    -- This attempt took too long, and another one has it now.
    refusal := 'being-checked';
    RETURN NEXT;
    RETURN;
  END IF;
  INSERT INTO public.attachments (
    id, uploader_id, conversation_id, width, height, full_type, full_bytes, full_key, preview_type, preview_bytes, preview_key
  ) VALUES (
    it.id, it.uploader_id, it.conversation_id, the_width, the_height,
    it.full_type, it.full_bytes, it.full_key, it.preview_type, it.preview_bytes, it.preview_key
  );
  DELETE FROM public.uploads u WHERE u.id = it.id;
  photo := it.id;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- What to sign links for, up to 50: the photos among `ids` that the user may see now, by the same rule as the policy.
-- Others are left out, whether they exist or not. The user's own memberships stay locked until the transaction ends, so
-- a removal waits for the links that were allowed before it. Only a refusal when there is no traffic left for them.
CREATE FUNCTION access.photo_links(ids text[], in_full boolean)
  RETURNS TABLE (photo text, key text, type text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  places text[];
  photos text[];
  keys text[];
  types text[];
  amount bigint;
BEGIN
  ids := ids[1:50];
  places := ARRAY(
    SELECT DISTINCT a.conversation_id FROM public.attachments a
      WHERE a.id = ANY(ids) AND access.in_conversation(a.conversation_id)
  );
  -- Clubs before conversations, as in lock_live_scope.
  PERFORM FROM public.club_members m
    WHERE m.profile_id = access.me()
      AND m.club_id IN (SELECT c.club_id FROM public.conversations c WHERE c.id = ANY(places))
    ORDER BY m.club_id FOR KEY SHARE;
  PERFORM FROM public.conversation_members m
    WHERE m.profile_id = access.me() AND m.conversation_id = ANY(places)
    ORDER BY m.conversation_id FOR KEY SHARE;
  -- Everything in one look: a photo that is deleted a moment later is still counted and returned as it was.
  SELECT array_agg(a.id), array_agg(v.key), array_agg(v.type), sum(v.bytes) INTO photos, keys, types, amount
    FROM public.attachments a
    LEFT JOIN public.messages m ON m.id = a.message_id
    CROSS JOIN LATERAL (
      SELECT a.full_key, a.full_type, a.full_bytes WHERE in_full
      UNION ALL SELECT a.preview_key, a.preview_type, a.preview_bytes WHERE NOT in_full
    ) v (key, type, bytes)
    WHERE a.id = ANY(ids) AND access.in_conversation(a.conversation_id)
      AND CASE WHEN a.message_id IS NULL THEN a.uploader_id = access.me() ELSE m.deleted_at IS NULL END;
  IF photos IS NULL THEN
    RETURN;
  END IF;
  refusal := access.take_traffic(amount);
  IF refusal IS NOT NULL THEN
    RETURN NEXT;
    RETURN;
  END IF;
  RETURN QUERY SELECT f.photo, f.key, f.type, NULL::text FROM unnest(photos, keys, types) f (photo, key, type);
END $$;
--> statement-breakpoint
-- The outbox, up to `most` files at a time. Nothing stays locked while the storage is asked, so a worker has two minutes
-- to say how it went. After that the next one tries. Files that keep failing come last.
CREATE FUNCTION access.next_storage_jobs(most integer) RETURNS TABLE (id text, key text)
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    WITH due AS MATERIALIZED (
      SELECT j.id FROM public.storage_jobs j WHERE j.due_at <= now()
        ORDER BY j.attempts, j.due_at LIMIT least(most, 100)
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.storage_jobs j SET due_at = now() + interval '2 minutes', attempts = j.attempts + 1
      FROM due WHERE j.id = due.id
      RETURNING j.id, j.key;
  END;
--> statement-breakpoint
-- With an error they stay. Without one they are done, or wait for the second time if the file can still come back.
CREATE FUNCTION access.finish_storage_jobs(ids text[], error text) RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.storage_jobs j SET last_error = error WHERE error IS NOT NULL AND j.id = ANY(ids);
    DELETE FROM public.storage_jobs j
      WHERE error IS NULL AND j.id = ANY(ids) AND coalesce(j.writable_until <= now(), true);
    UPDATE public.storage_jobs j SET due_at = j.writable_until, writable_until = NULL, attempts = 0, last_error = NULL
      WHERE error IS NULL AND j.id = ANY(ids);
  END;
--> statement-breakpoint
-- Ends uploads after an hour, and photos that weren't sent within a day. Their files go through the outbox. Sending a
-- photo locks its row, so a photo that is being sent is skipped, and one that is going can't be sent.
CREATE FUNCTION access.sweep_photos() RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    WITH old AS MATERIALIZED (
      SELECT u.id FROM public.uploads u
        WHERE u.created_at < now() - interval '1 hour' AND coalesce(u.claimed_at < now() - interval '2 minutes', true)
        ORDER BY u.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.uploads u USING old WHERE u.id = old.id;
    WITH old AS MATERIALIZED (
      SELECT a.id FROM public.attachments a
        WHERE a.message_id IS NULL AND a.created_at < now() - interval '1 day'
        ORDER BY a.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.attachments a USING old WHERE a.id = old.id;
    DELETE FROM public.photo_days d WHERE d.day < (now() AT TIME ZONE 'UTC')::date;
  END;
--> statement-breakpoint
-- As in 0014, and the photos go too.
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
    DELETE FROM public.message_reactions r WHERE r.message_id = message;
    DELETE FROM public.attachments a WHERE a.message_id = message;
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.after_upload(), access.drop_copies(public.uploads), access.after_attachment(),
  access.stored_bytes(), access.take_traffic(bigint), access.plan_upload(text, text, integer, text, integer),
  access.lock_upload(text), access.claim_upload(text), access.give_up_upload(text, text, boolean),
  access.finish_upload(text, text, integer, integer), access.photo_links(text[], boolean),
  access.next_storage_jobs(integer), access.finish_storage_jobs(text[], text), access.sweep_photos() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.plan_upload(text, text, integer, text, integer), access.claim_upload(text),
  access.give_up_upload(text, text, boolean), access.finish_upload(text, text, integer, integer),
  access.photo_links(text[], boolean), access.next_storage_jobs(integer), access.finish_storage_jobs(text[], text),
  access.sweep_photos() TO usuals_app;
