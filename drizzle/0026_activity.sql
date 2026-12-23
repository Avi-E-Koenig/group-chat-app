-- Their Activity, the newest first.
CREATE INDEX "notifications_recipient_id_created_at_id_index" ON "notifications" USING btree ("recipient_id","created_at","id");
--> statement-breakpoint
-- As in 0019, and each thread says how many of its unread replies are in Activity. Those that came while the channel
-- was muted aren't. The version that is still running ignores the new key.
CREATE OR REPLACE FUNCTION access.unread_with_threads(conversation text DEFAULT NULL)
  RETURNS TABLE (
    conversation_id text, latest_seq integer, read_seq integer, unread integer, mentions integer, threads jsonb
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    SELECT c.id, c.last_seq, m.last_read_seq, (
      SELECT count(*)::integer FROM (
        SELECT x.seq FROM public.messages x
          WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq AND x.parent_id IS NULL
            AND x.author_id <> access.me() AND x.deleted_at IS NULL
          LIMIT 100
      ) counted
    ), (
      SELECT count(*)::integer FROM (
        SELECT n.id FROM public.notifications n JOIN public.messages x ON x.id = n.message_id
          WHERE n.recipient_id = access.me() AND n.kind = 'mention'
            AND n.conversation_id = c.id AND n.seq > m.last_read_seq AND x.parent_id IS NULL
          LIMIT 100
      ) mentioned
    ), (
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.thread_id, 'latestSeq', replies.latest, 'readSeq', t.last_read_seq, 'count', replies.unread,
        'mentions', (
          SELECT count(*) FROM (
            SELECT n.id FROM public.notifications n JOIN public.messages x ON x.id = n.message_id
              WHERE n.recipient_id = access.me() AND n.kind = 'mention'
                AND n.conversation_id = c.id AND n.seq > t.last_read_seq AND x.parent_id = t.thread_id
              LIMIT 100
          ) mentioned
        ),
        'activity', (
          SELECT count(*) FROM (
            SELECT n.id FROM public.notifications n JOIN public.messages x ON x.id = n.message_id
              WHERE n.recipient_id = access.me() AND n.conversation_id = c.id AND n.seq > t.last_read_seq
                AND x.parent_id = t.thread_id
              LIMIT 100
          ) told
        )
      ) ORDER BY replies.latest DESC)
      FROM public.thread_members t
      CROSS JOIN LATERAL (
        SELECT count(*) AS unread, max(newest.seq) AS latest FROM (
          SELECT x.seq FROM public.messages x
            WHERE x.parent_id = t.thread_id AND x.seq > t.last_read_seq
              AND x.author_id <> access.me() AND x.deleted_at IS NULL
            ORDER BY x.seq DESC LIMIT 100
        ) newest
      ) replies
      WHERE t.profile_id = access.me() AND t.conversation_id = c.id AND replies.unread > 0
    )
    FROM public.conversation_members m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN public.club_members cm ON cm.club_id = c.club_id AND cm.profile_id = m.profile_id
    WHERE m.profile_id = access.me() AND (conversation IS NULL OR c.id = conversation);
  END;
