-- Who may touch what (ADR 0008). The migrations run as the owner, the app as `usuals_app`, Better Auth as
-- `usuals_auth`. Both app roles are created without a login; scripts/db/migrate.ts gives them a password.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usuals_app') THEN
    CREATE ROLE usuals_app NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usuals_auth') THEN
    CREATE ROLE usuals_auth NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
CREATE SCHEMA access;
--> statement-breakpoint
GRANT USAGE ON SCHEMA access TO usuals_app;
--> statement-breakpoint
-- The user this transaction acts for. Null when none was set, and null matches no row.
CREATE FUNCTION access.me() RETURNS text
  LANGUAGE sql STABLE
  RETURN nullif(current_setting('app.user_id', true), '');
--> statement-breakpoint
-- Membership questions run as the owner. Asked from inside a policy as the app, they would trigger the
-- membership tables' own policies, which ask the same questions again without end.
CREATE FUNCTION access.in_club(club text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.club_members m WHERE m.club_id = club AND m.profile_id = access.me()
  );
--> statement-breakpoint
-- Needs the club membership too, so losing the club cuts off every conversation in it, DMs included.
CREATE FUNCTION access.in_conversation(conversation text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.conversation_id = conversation AND m.profile_id = access.me()
  );
--> statement-breakpoint
CREATE FUNCTION access.shares_club_with(profile text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  RETURN EXISTS (
    SELECT FROM public.club_members mine
    JOIN public.club_members theirs ON theirs.club_id = mine.club_id
    WHERE mine.profile_id = access.me() AND theirs.profile_id = profile
  );
--> statement-breakpoint
-- The only way to write a message, so the app can't forge an author, a time or a seq. The order matters: lock,
-- then look for an earlier attempt, then take the seq. Taking it first would leave a gap for every retry.
-- Returns no row to a non-member.
CREATE FUNCTION access.send_message(conversation text, client_id uuid, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_seq integer;
BEGIN
  SELECT c.last_seq + 1 INTO next_seq FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  -- Asked under the lock: a send that waited must not outlive a removal that didn't.
  IF next_seq IS NULL OR NOT access.in_conversation(conversation) THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT * FROM public.messages m
    WHERE m.conversation_id = conversation AND m.author_id = access.me() AND m.client_msg_id = client_id;
  IF FOUND THEN
    RETURN;
  END IF;

  UPDATE public.conversations SET last_seq = next_seq WHERE id = conversation;
  RETURN QUERY INSERT INTO public.messages (conversation_id, seq, author_id, client_msg_id, body)
    VALUES (conversation, next_seq, access.me(), client_id, content) RETURNING *;
END $$;
--> statement-breakpoint
-- Leaving a club ends the memberships inside it, so joining again doesn't bring private channels back.
CREATE FUNCTION access.end_club_conversations() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.conversation_members m USING public.conversations c
    WHERE c.id = m.conversation_id AND c.club_id = OLD.club_id AND m.profile_id = OLD.profile_id;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER end_club_conversations AFTER DELETE ON club_members
  FOR EACH ROW EXECUTE FUNCTION access.end_club_conversations();
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA access FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA access TO usuals_app;
--> statement-breakpoint
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE clubs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE club_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE conversation_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE realtime_jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Grants are as narrow as today's features. Creating clubs, joining and leaving come with stage 3.
GRANT SELECT ON profiles, clubs, club_members, conversations, conversation_members, messages TO usuals_app;
--> statement-breakpoint
CREATE POLICY read_self_and_clubmates ON profiles FOR SELECT TO usuals_app
  USING (id = access.me() OR access.shares_club_with(id));
--> statement-breakpoint
CREATE POLICY read_own_clubs ON clubs FOR SELECT TO usuals_app USING (access.in_club(id));
--> statement-breakpoint
CREATE POLICY read_clubmates ON club_members FOR SELECT TO usuals_app USING (access.in_club(club_id));
--> statement-breakpoint
-- Public channels are listed for the whole club, so people can find and join them. Their messages are not.
CREATE POLICY read_listed ON conversations FOR SELECT TO usuals_app
  USING (access.in_conversation(id) OR (kind = 'public' AND access.in_club(club_id)));
--> statement-breakpoint
-- The subquery obeys the policy above, so members are visible exactly when the conversation is.
CREATE POLICY read_members ON conversation_members FOR SELECT TO usuals_app
  USING (EXISTS (SELECT FROM conversations c WHERE c.id = conversation_id));
--> statement-breakpoint
CREATE POLICY read_joined ON messages FOR SELECT TO usuals_app USING (access.in_conversation(conversation_id));
