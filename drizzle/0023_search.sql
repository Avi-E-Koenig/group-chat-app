-- What a message can be found by: its words in lower case, and its mentions as "@id" and "#id", because names change.
-- `lib/domain/search.ts` splits and folds text the same way: a sigma is the same letter at the end of a word. The
-- collation has Unicode's own rules, whatever the server's are.
CREATE FUNCTION access.search_words(body text) RETURNS tsvector
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN (
    SELECT array_to_tsvector(coalesce(
      array_agg(coalesce(found.term[1], left(replace(lower(found.term[2]), 'ς', 'σ'), 64))), '{}'
    ))
    FROM regexp_matches(
      normalize(body, NFC) COLLATE pg_catalog.pg_unicode_fast, '<([@#][A-Za-z0-9_-]+)>|([[:alnum:]]+)', 'g'
    ) AS found(term)
  );
--> statement-breakpoint
-- As in 0009: building the index keeps everyone from writing, so it doesn't queue behind someone and hold up the rest.
-- Writing then waits until this migration is done: a moment for the few hundred messages there are, but a larger table
-- would need CREATE INDEX CONCURRENTLY, outside of a transaction.
DO $$
BEGIN
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE messages IN SHARE MODE NOWAIT;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(0.1);
    END;
  END LOOP;
  RAISE EXCEPTION 'The table was never free' USING ERRCODE = 'lock_not_available';
END $$;
--> statement-breakpoint
CREATE INDEX "messages_by_word" ON "messages" USING gin (access.search_words("body")) WHERE "messages"."deleted_at" is null;
--> statement-breakpoint
-- The newest messages that fit, in this club's conversations that the user is in. A public channel they haven't joined
-- isn't searched. Asked as the app, Postgres would check access for every message before it looked at the words, and
-- couldn't use the index. So this returns nothing but ids, and the app reads those messages under its own policies.
-- All conversations share the index, so how long a search takes could in theory depend on messages they can't see.
-- `wanted` holds the mentions of whoever has one of the words in their name. In a direct message that the other person
-- has left they have no name, so `wanted_closed` counts there.
CREATE FUNCTION access.search_messages(
  club text, wanted tsquery, wanted_closed tsquery, before_at timestamptz, before_id text, most integer
) RETURNS SETOF text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    WITH mine AS MATERIALIZED (
      SELECT c.id, access.is_closed(c.id) AS closed
        FROM public.conversation_members m
        JOIN public.conversations c ON c.id = m.conversation_id
        JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
        WHERE m.profile_id = access.me() AND c.club_id = club
    )
    SELECT x.id FROM public.messages x JOIN mine ON mine.id = x.conversation_id
      WHERE x.deleted_at IS NULL AND access.search_words(x.body) @@ wanted
        AND (NOT mine.closed OR access.search_words(x.body) @@ wanted_closed)
        AND (before_at IS NULL OR (x.created_at, x.id) < (before_at, before_id))
      ORDER BY x.created_at DESC, x.id DESC LIMIT least(most, 100);
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.search_words(text),
  access.search_messages(text, tsquery, tsquery, timestamptz, text, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.search_messages(text, tsquery, tsquery, timestamptz, text, integer) TO usuals_app;
