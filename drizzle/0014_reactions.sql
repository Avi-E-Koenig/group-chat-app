CREATE TABLE "message_reactions" (
	"message_id" text NOT NULL,
	"emoji" text NOT NULL,
	"profile_id" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "message_reactions_message_id_emoji_profile_id_pk" PRIMARY KEY("message_id","emoji","profile_id"),
	CONSTRAINT "emoji_length" CHECK (octet_length("message_reactions"."emoji") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_reactions_profile_id_index" ON "message_reactions" USING btree ("profile_id");--> statement-breakpoint
ALTER TABLE "message_reactions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT ON message_reactions TO usuals_app;
--> statement-breakpoint
-- Whoever can read the message: the policy on messages applies in here too.
CREATE POLICY read_with_message ON message_reactions FOR SELECT TO usuals_app
  USING (EXISTS (SELECT FROM messages m WHERE m.id = message_id));
--> statement-breakpoint
-- Your own reaction, on or off, so repeating it changes nothing. It raises rev without marking the message as edited.
-- Takes the conversation's lock, like sending, so it can't overtake a removal or the message's deletion. With 20
-- different emoji there is no room for another, and the message comes back without it. Returns no row for a message
-- they can't see, one that is deleted, or one in a closed conversation.
CREATE FUNCTION access.set_reaction(message text, reaction text, is_on boolean) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  conversation text;
  current public.messages;
BEGIN
  -- Before the lock as well: waiting for it would show that the message exists.
  SELECT m.conversation_id INTO conversation FROM public.messages m
    WHERE m.id = message AND access.in_conversation(m.conversation_id);
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM FROM public.conversations c WHERE c.id = conversation FOR UPDATE;
  SELECT * INTO current FROM public.messages m WHERE m.id = message AND m.deleted_at IS NULL;
  IF NOT FOUND OR NOT access.in_conversation(conversation) OR access.is_closed(conversation) THEN
    RETURN;
  END IF;

  IF NOT is_on THEN
    DELETE FROM public.message_reactions r
      WHERE r.message_id = message AND r.emoji = reaction AND r.profile_id = access.me();
  ELSIF EXISTS (SELECT FROM public.message_reactions r WHERE r.message_id = message AND r.emoji = reaction)
    OR (SELECT count(DISTINCT r.emoji) FROM public.message_reactions r WHERE r.message_id = message) < 20 THEN
    INSERT INTO public.message_reactions (message_id, emoji, profile_id) VALUES (message, reaction, access.me())
      ON CONFLICT DO NOTHING;
  ELSE
    RETURN NEXT current;
    RETURN;
  END IF;
  IF FOUND THEN
    UPDATE public.messages m SET rev = m.rev + 1 WHERE m.id = message RETURNING * INTO current;
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.set_reaction(text, text, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.set_reaction(text, text, boolean) TO usuals_app;
--> statement-breakpoint
-- As in 0012, and the reactions go too.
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
  END IF;
  RETURN NEXT current;
END $$;
