CREATE TABLE "link_previews" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"url_hash" text NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT clock_timestamp() NOT NULL,
	"wants_image" boolean NOT NULL,
	"finished_at" timestamp (3) with time zone,
	"title" text,
	"description" text,
	"site_name" text,
	"image_key" text,
	"image_type" text,
	"image_bytes" integer,
	"image_width" integer,
	"image_height" integer,
	CONSTRAINT "link_image_is_whole" CHECK (num_nulls("link_previews"."image_key", "link_previews"."image_type", "link_previews"."image_bytes", "link_previews"."image_width", "link_previews"."image_height") in (0, 5)),
	CONSTRAINT "link_image_bytes" CHECK ("link_previews"."image_bytes" between 1 and 1048576)
);
--> statement-breakpoint
CREATE TABLE "message_previews" (
	"message_id" text PRIMARY KEY NOT NULL,
	"id" text DEFAULT gen_random_uuid()::text NOT NULL,
	"url_hash" text NOT NULL,
	"body_hash" text NOT NULL,
	"is_shown" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"site_name" text,
	"image_key" text,
	"image_type" text,
	"image_bytes" integer,
	"image_width" integer,
	"image_height" integer,
	CONSTRAINT "message_previews_id_unique" UNIQUE("id"),
	CONSTRAINT "card_image_is_whole" CHECK (num_nulls("message_previews"."image_key", "message_previews"."image_type", "message_previews"."image_bytes", "message_previews"."image_width", "message_previews"."image_height") in (0, 5))
);
--> statement-breakpoint
CREATE TABLE "preview_requests" (
	"profile_id" text NOT NULL,
	"message_id" text NOT NULL,
	"url_hash" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reserved" integer,
	"reserved_on" date,
	"is_done" boolean DEFAULT false NOT NULL,
	"is_retried" boolean DEFAULT false NOT NULL,
	CONSTRAINT "preview_requests_profile_id_message_id_url_hash_pk" PRIMARY KEY("profile_id","message_id","url_hash")
);
--> statement-breakpoint
ALTER TABLE "message_previews" ADD CONSTRAINT "message_previews_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_requests" ADD CONSTRAINT "preview_requests_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "link_previews_url_hash_started_at_index" ON "link_previews" USING btree ("url_hash","started_at");--> statement-breakpoint
CREATE INDEX "link_previews_started_at_index" ON "link_previews" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "message_previews_created_at_index" ON "message_previews" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "preview_requests_at_index" ON "preview_requests" USING btree ("at");
--> statement-breakpoint
ALTER TABLE link_previews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE preview_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE message_previews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Only the card, and not what would tell when it was made or where its file is. The other two tables stay out of reach.
GRANT SELECT (message_id, id, is_shown, title, description, site_name, image_width, image_height)
  ON message_previews TO usuals_app;
--> statement-breakpoint
CREATE POLICY read_with_message ON message_previews FOR SELECT TO usuals_app USING (
  is_shown AND EXISTS (SELECT FROM messages m WHERE m.id = message_id AND m.deleted_at IS NULL)
);
--> statement-breakpoint
-- As in 0021, with the images of links and cards.
CREATE OR REPLACE FUNCTION access.stored_bytes() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (SELECT coalesce(sum(2 * (u.full_bytes + u.preview_bytes)), 0) FROM public.uploads u)
    + (SELECT coalesce(sum(a.full_bytes + a.preview_bytes), 0) FROM public.attachments a)
    + (SELECT coalesce(sum(j.bytes), 0) FROM public.storage_jobs j)
    + (SELECT coalesce(sum(l.image_bytes), 0) FROM public.link_previews l)
    + (SELECT coalesce(sum(p.image_bytes), 0) FROM public.message_previews p);
--> statement-breakpoint
-- The image of a link or a card that goes. Until it is finished our own server may still be writing the file, but it
-- gives up long before ten minutes.
CREATE FUNCTION access.after_preview() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  is_done boolean := CASE TG_TABLE_NAME WHEN 'link_previews' THEN to_jsonb(OLD) ->> 'finished_at' IS NOT NULL
    ELSE (to_jsonb(OLD) ->> 'is_shown')::boolean END;
BEGIN
  INSERT INTO public.storage_jobs (key, bytes, writable_until)
    VALUES (OLD.image_key, OLD.image_bytes, CASE WHEN NOT is_done THEN now() + interval '10 minutes' END);
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Also when only the image goes and the text stays.
CREATE TRIGGER after_link_preview AFTER DELETE ON link_previews
  FOR EACH ROW WHEN (OLD.image_key IS NOT NULL) EXECUTE FUNCTION access.after_preview();
--> statement-breakpoint
CREATE TRIGGER after_link_preview_image AFTER UPDATE ON link_previews
  FOR EACH ROW WHEN (OLD.image_key IS NOT NULL AND NEW.image_key IS NULL) EXECUTE FUNCTION access.after_preview();
--> statement-breakpoint
CREATE TRIGGER after_message_preview AFTER DELETE ON message_previews
  FOR EACH ROW WHEN (OLD.image_key IS NOT NULL) EXECUTE FUNCTION access.after_preview();
--> statement-breakpoint
CREATE TRIGGER after_message_preview_image AFTER UPDATE ON message_previews
  FOR EACH ROW WHEN (OLD.image_key IS NOT NULL AND NEW.image_key IS NULL) EXECUTE FUNCTION access.after_preview();
--> statement-breakpoint
-- A deleted message loses its card, and so does one that changes without keep_card: the version of the site from before
-- there were cards doesn't know it.
CREATE FUNCTION access.after_message_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.message_previews p
    WHERE p.message_id = NEW.id AND (NEW.deleted_at IS NOT NULL OR p.body_hash <> md5(NEW.body));
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER after_message_changed AFTER UPDATE OF body, deleted_at ON messages
  FOR EACH ROW WHEN (OLD.body <> NEW.body OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION access.after_message_changed();
--> statement-breakpoint
-- Room for `amount` more bytes in the storage. The limit is that of plan_upload, and so is the lock.
CREATE FUNCTION access.has_room(amount integer) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('storage'));
  RETURN access.stored_bytes() + amount <= 4000000000;
END $$;
--> statement-breakpoint
-- Holds room in the user's daily allowance for the largest image there can be, twice: for the link and for the card.
-- It happens before anyone looks whether the link is known, so the allowance can't tell. True when there was enough.
CREATE FUNCTION access.reserve_card(the_message text, the_hash text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  held integer;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  SELECT r.reserved INTO held FROM public.preview_requests r
    WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash FOR UPDATE;
  IF held IS NULL THEN
    INSERT INTO public.photo_days AS d (profile_id, day, bytes) VALUES (access.me(), today, 2097152)
      ON CONFLICT (profile_id, day) DO UPDATE SET bytes = d.bytes + excluded.bytes
        WHERE d.bytes + excluded.bytes <= 41943040;
    held := CASE WHEN FOUND THEN 2097152 ELSE 0 END;
    UPDATE public.preview_requests r SET reserved = held, reserved_on = today
      WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash;
  END IF;
  RETURN held > 0;
END $$;
--> statement-breakpoint
-- Gives back what the card didn't need of it.
CREATE FUNCTION access.settle_card(the_message text, the_hash text, used integer) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  held public.preview_requests;
BEGIN
  SELECT * INTO held FROM public.preview_requests r
    WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash FOR UPDATE;
  IF held.reserved > 0 THEN
    UPDATE public.photo_days d SET bytes = d.bytes - held.reserved + used
      WHERE d.profile_id = access.me() AND d.day = held.reserved_on;
  END IF;
  UPDATE public.preview_requests r SET reserved = NULL, reserved_on = NULL
    WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash;
END $$;
--> statement-breakpoint
-- What to do about the link of the user's own message: "fetch" it, "wait" for whoever is fetching it, "ready", or "failed"
-- in the past hour. No row when they had 30 in that time, or it isn't their message.
-- `took` is how many milliseconds the fetch took. A result that is there already has to wait that long as well, or it
-- would show that someone else had the link before.
CREATE FUNCTION access.start_preview(the_message text, the_hash text)
  RETURNS TABLE (step text, preview text, took integer)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  known public.link_previews;
  has_allowance boolean;
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.messages m WHERE m.id = the_message AND m.author_id = access.me() AND m.deleted_at IS NULL
      AND access.in_conversation(m.conversation_id)
  ) THEN
    RETURN;
  END IF;
  -- One at a time for each person, or several at once would all be the thirtieth.
  PERFORM pg_advisory_xact_lock(hashtext('previews of ' || access.me()));
  IF NOT EXISTS (
    SELECT FROM public.preview_requests r
      WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash
        AND r.at > now() - interval '1 hour'
  ) THEN
    IF (
      SELECT count(*) FROM public.preview_requests r
        WHERE r.profile_id = access.me() AND r.at > now() - interval '1 hour'
    ) >= 30 THEN
      RETURN;
    END IF;
    INSERT INTO public.preview_requests (profile_id, message_id, url_hash) VALUES (access.me(), the_message, the_hash)
      ON CONFLICT (profile_id, message_id, url_hash) DO UPDATE SET at = now(), is_done = false;
  END IF;
  has_allowance := access.reserve_card(the_message, the_hash);

  -- And one at a time for each link, so only one of them starts.
  PERFORM pg_advisory_xact_lock(hashtext('preview ' || the_hash));
  SELECT * INTO known FROM public.link_previews l
    WHERE l.url_hash = the_hash AND (l.wants_image OR NOT has_allowance)
      AND CASE WHEN l.finished_at IS NULL THEN l.started_at > clock_timestamp() - interval '30 seconds'
        WHEN l.title IS NULL THEN l.finished_at > now() - interval '1 hour'
        ELSE l.finished_at > now() - interval '30 days' END
    ORDER BY l.started_at DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.link_previews AS l (url_hash, wants_image) VALUES (the_hash, has_allowance) RETURNING l.id INTO preview;
    step := 'fetch';
  ELSIF known.finished_at IS NULL THEN
    step := 'wait';
  ELSE
    step := CASE WHEN known.title IS NULL THEN 'failed' ELSE 'ready' END;
    preview := known.id;
    took := (extract(epoch FROM known.finished_at - known.started_at) * 1000)::integer;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Where the image of a link that is being fetched goes. Null when there is no room for it, whoever fetches it has no
-- allowance, or the fetch took too long.
CREATE FUNCTION access.plan_link_image(
  the_preview text, the_type text, the_bytes integer, the_width integer, the_height integer
) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  place text;
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.link_previews l
      WHERE l.id = the_preview AND l.wants_image AND l.finished_at IS NULL
        AND l.started_at > clock_timestamp() - interval '30 seconds'
  ) OR NOT access.has_room(the_bytes) THEN
    RETURN NULL;
  END IF;
  UPDATE public.link_previews l SET image_key = 'links/' || gen_random_uuid(), image_type = the_type,
      image_bytes = the_bytes, image_width = the_width, image_height = the_height
    WHERE l.id = the_preview AND l.finished_at IS NULL RETURNING l.image_key INTO place;
  RETURN place;
END $$;
--> statement-breakpoint
-- Stores what was found, or with no title that nothing was. After 30 seconds someone else may have started again, so a
-- late result is dropped.
CREATE FUNCTION access.finish_preview(
  the_preview text, the_title text, the_description text, the_site text, has_image boolean
) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- First, so its file is known to be unfinished.
  UPDATE public.link_previews l
    SET image_key = NULL, image_type = NULL, image_bytes = NULL, image_width = NULL, image_height = NULL
    WHERE l.id = the_preview AND l.finished_at IS NULL AND l.image_key IS NOT NULL
      AND (the_title IS NULL OR NOT has_image);
  UPDATE public.link_previews l SET finished_at = clock_timestamp(), title = the_title, description = the_description,
      site_name = the_site
    WHERE l.id = the_preview AND l.finished_at IS NULL AND l.started_at > clock_timestamp() - interval '30 seconds';
END $$;
--> statement-breakpoint
-- The user's own message, with its conversation locked, while it still says what the link was taken from. Editing or
-- deleting it waits.
CREATE FUNCTION access.lock_own_message(the_message text) RETURNS public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.messages;
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = the_message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO it FROM public.messages m
    WHERE m.id = the_message AND m.author_id = access.me() AND m.deleted_at IS NULL;
  IF FOUND AND access.in_conversation(it.conversation_id) AND NOT access.is_closed(it.conversation_id) THEN
    RETURN it;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Makes the card, which nobody sees yet, and says which file to copy where. No row when the message is gone or changed,
-- or shows this card already. The image counts twice, for the link's copy too, whoever stored that one.
CREATE FUNCTION access.plan_card(the_message text, the_body text, the_preview text)
  RETURNS TABLE (card text, from_key text, to_key text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.messages := access.lock_own_message(the_message);
  found_there public.link_previews;
  has_room boolean;
BEGIN
  IF it.id IS NULL OR it.body <> the_body THEN
    RETURN;
  END IF;
  -- Shared, so that the sweep leaves it alone.
  SELECT * INTO found_there FROM public.link_previews l WHERE l.id = the_preview AND l.title IS NOT NULL FOR SHARE;
  IF NOT FOUND OR EXISTS (
    SELECT FROM public.message_previews p
      WHERE p.message_id = the_message AND p.url_hash = found_there.url_hash AND p.is_shown
  ) THEN
    RETURN;
  END IF;
  DELETE FROM public.message_previews p WHERE p.message_id = the_message;
  PERFORM pg_advisory_xact_lock(hashtext('previews of ' || access.me()));
  has_room := access.reserve_card(the_message, found_there.url_hash) AND found_there.image_key IS NOT NULL
    AND access.has_room(found_there.image_bytes);
  PERFORM access.settle_card(the_message, found_there.url_hash,
    CASE WHEN has_room THEN 2 * found_there.image_bytes ELSE 0 END);
  INSERT INTO public.message_previews AS p (
    message_id, url_hash, body_hash, title, description, site_name, image_key, image_type, image_bytes, image_width, image_height
  ) SELECT the_message, l.url_hash, md5(it.body), l.title, l.description, l.site_name, i.*
    FROM public.link_previews l
    LEFT JOIN LATERAL (
      SELECT 'c/' || it.conversation_id || '/' || gen_random_uuid(), l.image_type, l.image_bytes, l.image_width, l.image_height
    ) i ON has_room
    WHERE l.id = the_preview
    RETURNING p.id, p.image_key INTO card, to_key;
  from_key := CASE WHEN has_room THEN found_there.image_key END;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Shows the card once its image is copied. Returns the message, or nothing when it was changed or deleted meanwhile:
-- both take an unfinished card with them. `rev` goes up, or an older copy could win in the browser. It isn't an edit.
CREATE FUNCTION access.show_card(the_card text, has_image boolean) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.messages := access.lock_own_message((SELECT p.message_id FROM public.message_previews p WHERE p.id = the_card));
BEGIN
  IF it.id IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.message_previews p
    SET image_key = NULL, image_type = NULL, image_bytes = NULL, image_width = NULL, image_height = NULL
    WHERE p.id = the_card AND NOT p.is_shown AND NOT has_image;
  UPDATE public.message_previews p SET is_shown = true WHERE p.id = the_card AND NOT p.is_shown;
  IF FOUND THEN
    RETURN QUERY UPDATE public.messages m SET rev = m.rev + 1 WHERE m.id = it.id RETURNING m.*;
  END IF;
END $$;
--> statement-breakpoint
-- There is nothing left to do for the link of the user's own message: the card and its hint are out, or there is none.
CREATE FUNCTION access.end_preview(the_message text, the_hash text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('previews of ' || access.me()));
  PERFORM access.settle_card(the_message, the_hash, 0);
  UPDATE public.preview_requests r SET is_done = true
    WHERE r.profile_id = access.me() AND r.message_id = the_message AND r.url_hash = the_hash;
END $$;
--> statement-breakpoint
-- Up to 20 messages whose link was never finished, each of them only once. Two minutes are longer than it can take.
CREATE FUNCTION access.claim_unfinished_previews() RETURNS TABLE (profile text, message text)
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    WITH waiting AS MATERIALIZED (
      SELECT r.profile_id, r.message_id, r.url_hash FROM public.preview_requests r
        WHERE NOT r.is_done AND NOT r.is_retried
          AND r.at BETWEEN now() - interval '1 hour' AND now() - interval '2 minutes'
        ORDER BY r.at LIMIT 20 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.preview_requests r SET is_retried = true FROM waiting w
      WHERE (r.profile_id, r.message_id, r.url_hash) = (w.profile_id, w.message_id, w.url_hash)
      RETURNING r.profile_id, r.message_id;
  END;
--> statement-breakpoint
-- Before the user's own message changes: its card stays only if the new text has the same first link.
CREATE FUNCTION access.keep_card(the_message text, the_hash text, new_body text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  it public.messages := access.lock_own_message(the_message);
BEGIN
  DELETE FROM public.message_previews p
    WHERE p.message_id = it.id AND NOT (p.is_shown AND p.url_hash IS NOT DISTINCT FROM the_hash);
  UPDATE public.message_previews p SET body_hash = md5(new_body) WHERE p.message_id = it.id;
END $$;
--> statement-breakpoint
-- What to sign links for, up to 50: the images of the cards among `ids` that the user may see now. As photo_links.
CREATE FUNCTION access.card_links(ids text[]) RETURNS TABLE (card text, key text, type text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  places text[];
  cards text[];
  keys text[];
  types text[];
  amount bigint;
BEGIN
  ids := ids[1:50];
  places := ARRAY(
    SELECT DISTINCT m.conversation_id FROM public.message_previews p JOIN public.messages m ON m.id = p.message_id
      WHERE p.id = ANY(ids) AND access.in_conversation(m.conversation_id)
  );
  -- Clubs before conversations, as in lock_live_scope.
  PERFORM FROM public.club_members m
    WHERE m.profile_id = access.me()
      AND m.club_id IN (SELECT c.club_id FROM public.conversations c WHERE c.id = ANY(places))
    ORDER BY m.club_id FOR KEY SHARE;
  PERFORM FROM public.conversation_members m
    WHERE m.profile_id = access.me() AND m.conversation_id = ANY(places)
    ORDER BY m.conversation_id FOR KEY SHARE;
  SELECT array_agg(p.id), array_agg(p.image_key), array_agg(p.image_type), sum(p.image_bytes)
    INTO cards, keys, types, amount
    FROM public.message_previews p JOIN public.messages m ON m.id = p.message_id
    WHERE p.id = ANY(ids) AND p.is_shown AND p.image_key IS NOT NULL AND m.deleted_at IS NULL
      AND access.in_conversation(m.conversation_id);
  IF cards IS NULL THEN
    RETURN;
  END IF;
  refusal := access.take_traffic(amount);
  IF refusal IS NOT NULL THEN
    RETURN NEXT;
    RETURN;
  END IF;
  RETURN QUERY SELECT f.card, f.key, f.type, NULL::text FROM unnest(cards, keys, types) f (card, key, type);
END $$;
--> statement-breakpoint
-- Forgets results that nobody can use any more, fetches and cards that a crash left unfinished, and images of cards after
-- 90 days (the card stays). Their files go through the outbox. Nothing here waits for a row that is in use.
CREATE FUNCTION access.sweep_previews() RETURNS void
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    -- What two crashes never settled goes back.
    WITH old AS (
      DELETE FROM public.preview_requests r WHERE r.at < now() - interval '1 hour'
        RETURNING r.profile_id, r.reserved_on, r.reserved
    )
    UPDATE public.photo_days d SET bytes = d.bytes - held.bytes
      FROM (SELECT o.profile_id, o.reserved_on, sum(o.reserved) AS bytes FROM old o WHERE o.reserved > 0 GROUP BY 1, 2) held
      WHERE d.profile_id = held.profile_id AND d.day = held.reserved_on;
    WITH old AS MATERIALIZED (
      SELECT l.id FROM public.link_previews l
        WHERE l.started_at < now() - CASE WHEN l.finished_at IS NULL THEN interval '10 minutes'
          WHEN l.title IS NULL THEN interval '1 hour 1 minute' ELSE interval '30 days 1 minute' END
        LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.link_previews l USING old WHERE l.id = old.id;
    WITH old AS MATERIALIZED (
      SELECT p.id FROM public.message_previews p WHERE NOT p.is_shown AND p.created_at < now() - interval '10 minutes'
        LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.message_previews p USING old WHERE p.id = old.id;
    WITH old AS MATERIALIZED (
      SELECT p.id FROM public.message_previews p
        WHERE p.image_key IS NOT NULL AND p.created_at < now() - interval '90 days'
        ORDER BY p.created_at LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.message_previews p
      SET image_key = NULL, image_type = NULL, image_bytes = NULL, image_width = NULL, image_height = NULL
      FROM old WHERE p.id = old.id;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.after_preview(), access.after_message_changed(), access.has_room(integer), access.reserve_card(text, text),
  access.settle_card(text, text, integer),
  access.start_preview(text, text), access.plan_link_image(text, text, integer, integer, integer),
  access.finish_preview(text, text, text, text, boolean), access.lock_own_message(text),
  access.plan_card(text, text, text), access.show_card(text, boolean), access.keep_card(text, text, text), access.end_preview(text, text),
  access.claim_unfinished_previews(),
  access.card_links(text[]), access.sweep_previews() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.start_preview(text, text),
  access.plan_link_image(text, text, integer, integer, integer),
  access.finish_preview(text, text, text, text, boolean), access.plan_card(text, text, text),
  access.show_card(text, boolean), access.keep_card(text, text, text), access.end_preview(text, text),
  access.claim_unfinished_previews(), access.card_links(text[]),
  access.sweep_previews() TO usuals_app;
