-- Clubs from before this had no owner. Someone who can sign in comes first. This is the first statement because a token
-- request locks memberships before it reads conversations, and the other way round could deadlock.
UPDATE club_members m SET role = 'owner' FROM (
  SELECT DISTINCT ON (x.club_id) x.club_id, x.profile_id
    FROM club_members x LEFT JOIN auth."user" u ON u.id = x.profile_id
    WHERE NOT EXISTS (SELECT FROM club_members o WHERE o.club_id = x.club_id AND o.role = 'owner')
    ORDER BY x.club_id, u.id IS NULL, x.joined_at, x.profile_id
) first WHERE m.club_id = first.club_id AND m.profile_id = first.profile_id;
--> statement-breakpoint
ALTER TABLE "clubs" ADD COLUMN "invite_code" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "is_main" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_owner_per_club" ON "club_members" USING btree ("club_id") WHERE "club_members"."role" = 'owner';--> statement-breakpoint
CREATE UNIQUE INDEX "one_main_channel_per_club" ON "conversations" USING btree ("club_id") WHERE "conversations"."is_main";--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_invite_code_unique" UNIQUE("invite_code");--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "name_length" CHECK (length(btrim("clubs"."name")) between 1 and 60);--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "description_length" CHECK (length("clubs"."description") <= 200);--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "main_channel_is_public" CHECK (not "conversations"."is_main" or "conversations"."kind" = 'public');--> statement-breakpoint
-- And their first public channel becomes the main one.
UPDATE conversations c SET is_main = true WHERE c.id IN (
  SELECT DISTINCT ON (x.club_id) x.id FROM conversations x WHERE x.kind = 'public' ORDER BY x.club_id, x.created_at, x.id
);
--> statement-breakpoint
-- With the unique index above: exactly one owner per club. Checked at the end of the transaction, so creating a club
-- and its owner takes two steps, and deleting a club takes its members along.
CREATE FUNCTION access.require_owner() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  club text := CASE TG_TABLE_NAME WHEN 'clubs' THEN to_jsonb(NEW) ->> 'id' ELSE to_jsonb(OLD) ->> 'club_id' END;
BEGIN
  IF EXISTS (SELECT FROM public.clubs c WHERE c.id = club)
    AND NOT EXISTS (SELECT FROM public.club_members m WHERE m.club_id = club AND m.role = 'owner') THEN
    RAISE EXCEPTION 'A club needs an owner' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER require_owner AFTER INSERT ON clubs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION access.require_owner();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER require_owner AFTER UPDATE OR DELETE ON club_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION access.require_owner();
--> statement-breakpoint
-- Everything below that changes a club takes the same locks in the same order: the club, the person, then its
-- channels. Whoever holds the club's lock knows that nobody's role or membership in it changes meanwhile.
CREATE FUNCTION access.role_in(club text) RETURNS public.club_role
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN (SELECT m.role FROM public.club_members m WHERE m.club_id = club AND m.profile_id = access.me());
--> statement-breakpoint
-- Whether the user can be in one more club with this many more channels. Lock their profile first. 150 channels fit
-- in one Ably connection, which takes 200.
CREATE FUNCTION access.over_limit(more_channels bigint) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN CASE
    WHEN (SELECT count(*) FROM public.club_members m WHERE m.profile_id = access.me()) >= 10 THEN 'too-many-clubs'
    WHEN (SELECT count(*) FROM public.conversation_members m WHERE m.profile_id = access.me()) + more_channels > 150
      THEN 'too-many-channels'
  END;
--> statement-breakpoint
-- A club with its owner and its first channel. Returns its id, or why not.
CREATE FUNCTION access.create_club(club_name text, club_description text, club_crest text, club_colors text)
  RETURNS TABLE (club text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  main text;
BEGIN
  PERFORM FROM public.profiles p WHERE p.id = access.me() FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  refusal := access.over_limit(1);
  IF refusal IS NULL THEN
    INSERT INTO public.clubs (name, description, crest, color_pair)
      VALUES (club_name, club_description, club_crest, club_colors) RETURNING id INTO club;
    INSERT INTO public.club_members (club_id, profile_id, role) VALUES (club, access.me(), 'owner');
    INSERT INTO public.conversations (club_id, kind, name, topic, is_main, created_by)
      VALUES (club, 'public', 'general', '', true, access.me()) RETURNING id INTO main;
    INSERT INTO public.conversation_members (conversation_id, profile_id) VALUES (main, access.me());
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- What someone with the link sees before joining. The club's id only if they are in it already.
CREATE FUNCTION access.preview_invite(code text)
  RETURNS TABLE (name text, crest text, color_pair text, members integer, joined_club text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.name, c.crest, c.color_pair,
        (SELECT count(*)::integer FROM public.club_members m WHERE m.club_id = c.id),
        CASE WHEN access.in_club(c.id) THEN c.id END
      FROM public.clubs c WHERE c.invite_code = code AND access.me() IS NOT NULL;
  END;
--> statement-breakpoint
-- Into the club and all its public channels, or nothing at all. The code is looked up under the club's lock: joining
-- while the link is reset either happened before that or finds nothing. Returns no row for a code that doesn't work.
CREATE FUNCTION access.join_club(code text) RETURNS TABLE (club text, refusal text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  channels text[];
BEGIN
  SELECT c.id INTO club FROM public.clubs c WHERE c.invite_code = code FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF access.in_club(club) THEN
    RETURN NEXT;
    RETURN;
  END IF;
  PERFORM FROM public.profiles p WHERE p.id = access.me() FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- Waits for messages on their way, and holds up new ones, so that "everything read" is exact.
  channels := ARRAY(
    SELECT c.id FROM public.conversations c WHERE c.club_id = club AND c.kind = 'public' ORDER BY c.id FOR KEY SHARE
  );
  refusal := CASE
    WHEN (SELECT count(*) FROM public.club_members m WHERE m.club_id = club) >= 200 THEN 'club-full'
    ELSE access.over_limit(cardinality(channels))
  END;
  IF refusal IS NULL THEN
    INSERT INTO public.club_members (club_id, profile_id) VALUES (club, access.me());
    INSERT INTO public.conversation_members (conversation_id, profile_id) SELECT unnest(channels), access.me();
  ELSE
    club := NULL;
  END IF;
  RETURN NEXT;
END $$;
--> statement-breakpoint
-- Only the owner. False for anyone else, and for a club that doesn't exist.
CREATE FUNCTION access.edit_club(club text, club_name text, club_description text, club_crest text, club_colors text)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = club FOR NO KEY UPDATE;
  IF access.role_in(club) IS DISTINCT FROM 'owner' THEN
    RETURN false;
  END IF;
  UPDATE public.clubs SET name = club_name, description = club_description, crest = club_crest, color_pair = club_colors
    WHERE id = club;
  RETURN true;
END $$;
--> statement-breakpoint
-- The owner and admins. The old link stops working when this commits.
CREATE FUNCTION access.reset_invite(club text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM FROM public.clubs c WHERE c.id = club FOR NO KEY UPDATE;
  IF coalesce(access.role_in(club) NOT IN ('owner', 'admin'), true) THEN
    RETURN false;
  END IF;
  UPDATE public.clubs SET invite_code = DEFAULT WHERE id = club;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.require_owner(), access.role_in(text), access.over_limit(bigint),
  access.create_club(text, text, text, text), access.preview_invite(text), access.join_club(text),
  access.edit_club(text, text, text, text, text), access.reset_invite(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.create_club(text, text, text, text), access.preview_invite(text), access.join_club(text),
  access.edit_club(text, text, text, text, text), access.reset_invite(text) TO usuals_app;
