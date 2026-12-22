ALTER TABLE "messages" DROP CONSTRAINT "body_length";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "edited_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "rev" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "body_length" CHECK (case when "messages"."deleted_at" is null then length("messages"."body") between 1 and 4000 else "messages"."body" = '' end);--> statement-breakpoint
-- Your own message, while you are in the conversation. Takes the conversation's lock first, like sending, so the
-- check can't be overtaken. Someone who was already mentioned isn't notified again, and someone no longer mentioned
-- loses the notification. Returns no row for a message that isn't yours, is deleted or doesn't exist.
CREATE FUNCTION access.edit_message(message text, content text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO current FROM public.messages m
    WHERE m.id = message AND m.author_id = access.me() AND m.deleted_at IS NULL;
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id) THEN
    RETURN;
  END IF;

  IF current.body <> content THEN
    UPDATE public.messages m SET body = content, edited_at = clock_timestamp(), rev = m.rev + 1
      WHERE m.id = message RETURNING * INTO current;
    DELETE FROM public.notifications n
      WHERE n.message_id = message AND n.kind = 'mention'
        AND n.recipient_id NOT IN (SELECT token.match[1] FROM regexp_matches(content, '<@([A-Za-z0-9_-]+)>', 'g') AS token(match));
    PERFORM access.notify_mentioned(current);
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
-- As above. The text and the notifications are gone for good, and the row stays so that seq keeps no gap.
CREATE FUNCTION access.delete_message(message text) RETURNS SETOF public.messages
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current public.messages;
BEGIN
  PERFORM FROM public.conversations c
    WHERE c.id = (SELECT m.conversation_id FROM public.messages m WHERE m.id = message AND m.author_id = access.me())
    FOR UPDATE;
  SELECT * INTO current FROM public.messages m WHERE m.id = message AND m.author_id = access.me();
  IF NOT FOUND OR NOT access.in_conversation(current.conversation_id) THEN
    RETURN;
  END IF;

  IF current.deleted_at IS NULL THEN
    UPDATE public.messages m SET body = '', deleted_at = clock_timestamp(), rev = m.rev + 1
      WHERE m.id = message RETURNING * INTO current;
    DELETE FROM public.notifications n WHERE n.message_id = message;
  END IF;
  RETURN NEXT current;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.edit_message(text, text), access.delete_message(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.edit_message(text, text), access.delete_message(text) TO usuals_app;
