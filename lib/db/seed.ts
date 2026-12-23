import type pg from "pg";
import { guestData } from "../source/guest/data.ts";

const CHANNELS = ["ch_run_thursday_run", "ch_run_race_day"];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Puts the sample run club with two channels in the database and lets the given profiles in. Its authors become
 * profiles without a sign-in, and the first person let in owns it. Safe to repeat: an existing club is kept, and only
 * missing members are added.
 *
 * It starts from the guest data, which has already dropped agents and anything private.
 */
export async function seedClub(client: pg.Client | pg.PoolClient, memberIds: string[]): Promise<void> {
  const data = guestData();
  const club = data.clubs.find(({ id }) => id === data.startClubId)!;
  // Whole days, so the clock times in the conversation stay true.
  const shift = Math.floor((Date.now() - Date.parse(data.now)) / DAY_MS) * DAY_MS;

  await client.query("BEGIN");
  try {
    const { rows: existing } = await client.query(
      // Anyone can give their club this name, so it also has to be one of theirs.
      `SELECT id FROM clubs c WHERE name = $1
         AND EXISTS (SELECT FROM club_members m WHERE m.club_id = c.id AND m.profile_id = ANY($2))
       ORDER BY created_at LIMIT 1`,
      [club.name, memberIds],
    );
    let clubId: string = existing[0]?.id;
    if (!clubId) {
      const inserted = await client.query(
        "INSERT INTO clubs (name, description, crest, color_pair) VALUES ($1, $2, $3, $4) RETURNING id",
        [club.name, club.description, club.crest, club.colorPair],
      );
      clubId = inserted.rows[0].id;

      // New ids for everything: the sample's are public, and the same ones in two databases would share live events.
      const ids = new Map<string, string>();
      for (const person of data.people.filter(({ id }) => club.memberIds.includes(id))) {
        const { rows } = await client.query(
          "INSERT INTO profiles (id, display_name, avatar_seed) VALUES (uuidv7()::text, $1, $2) RETURNING id",
          [person.name, person.avatarSeed],
        );
        ids.set(person.id, rows[0].id);
        await client.query("INSERT INTO club_members (club_id, profile_id) VALUES ($1, $2)", [clubId, rows[0].id]);
      }
      for (const channel of club.channels.filter(({ id }) => CHANNELS.includes(id))) {
        const { rows } = await client.query(
          "INSERT INTO conversations (club_id, kind, name, topic, is_main, created_at) VALUES ($1, 'public', $2, $3, $4, clock_timestamp()) RETURNING id",
          [clubId, channel.name, "topic" in channel ? channel.topic : "", channel.id === CHANNELS[0]],
        );
        ids.set(channel.id, rows[0].id);
      }
      for (const channelId of CHANNELS) {
        const conversationId = ids.get(channelId);
        await client.query(
          "INSERT INTO conversation_members (conversation_id, profile_id) SELECT $1, profile_id FROM club_members WHERE club_id = $2",
          [conversationId, clubId],
        );
        const messages = data.messages[channelId]!;
        for (const { id, seq, authorId, body, createdAt, parentId, reactions = [] } of messages) {
          const { rows } = await client.query(
            "INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body, created_at, parent_id) VALUES ($1, $2, $3, uuidv7(), $4, $5, $6) RETURNING id",
            [
              conversationId,
              seq,
              ids.get(authorId),
              body.replace(/<([@#])([\w-]+)>/g, (_, kind, id) => `<${kind}${ids.get(id) ?? id}>`),
              new Date(Date.parse(createdAt) + shift),
              // It comes after what it answers.
              parentId ? ids.get(parentId) : null,
            ],
          );
          ids.set(id, rows[0].id);
          if (parentId) {
            await client.query(
              `INSERT INTO thread_members (thread_id, conversation_id, profile_id, last_read_seq)
               SELECT p.id, p.conversation_id, person, $3 - 1
                 FROM messages p, unnest(ARRAY[p.author_id, $2]) AS people (person)
                 WHERE p.id = $1
               ON CONFLICT DO NOTHING`,
              [ids.get(parentId), ids.get(authorId), seq],
            );
          }
          for (const { emoji, by } of reactions) {
            for (const personId of by.filter((id) => ids.has(id))) {
              await client.query("INSERT INTO message_reactions (message_id, emoji, profile_id) VALUES ($1, $2, $3)", [
                rows[0].id,
                emoji,
                ids.get(personId),
              ]);
            }
          }
        }
        await client.query("UPDATE conversations SET last_seq = $1 WHERE id = $2", [messages.length, conversationId]);
      }
    }
    for (const memberId of memberIds) {
      // The first of them owns it.
      await client.query(
        `INSERT INTO club_members (club_id, profile_id, role)
         SELECT $1, $2, CASE WHEN EXISTS (SELECT FROM club_members WHERE club_id = $1 AND role = 'owner')
           THEN 'member' ELSE 'owner' END::club_role
         ON CONFLICT DO NOTHING`,
        [clubId, memberId],
      );
      await client.query(
        `INSERT INTO conversation_members (conversation_id, profile_id)
         SELECT id, $2 FROM conversations WHERE club_id = $1 AND kind = 'public' ON CONFLICT DO NOTHING`,
        [clubId, memberId],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
