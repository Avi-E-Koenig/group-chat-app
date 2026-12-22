import type pg from "pg";
import { guestData } from "../source/guest/data.ts";

const CHANNELS = ["ch_run_thursday_run", "ch_run_race_day"];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Puts the sample run club with two channels in the database and lets the given profiles in. Its authors become
 * profiles without a sign-in. Safe to repeat: an existing club is kept, and only missing members are added.
 *
 * It starts from the guest data, which has already dropped agents, replies and anything private.
 */
export async function seedClub(client: pg.Client | pg.PoolClient, memberIds: string[]): Promise<void> {
  const data = guestData();
  const club = data.clubs.find(({ id }) => id === data.startClubId)!;
  // Whole days, so the clock times in the conversation stay true.
  const shift = Math.floor((Date.now() - Date.parse(data.now)) / DAY_MS) * DAY_MS;

  await client.query("BEGIN");
  try {
    const { rows: existing } = await client.query("SELECT id FROM clubs WHERE name = $1 ORDER BY created_at LIMIT 1", [
      club.name,
    ]);
    let clubId: string = existing[0]?.id;
    if (!clubId) {
      const inserted = await client.query(
        "INSERT INTO clubs (name, crest, color_pair) VALUES ($1, $2, $3) RETURNING id",
        [club.name, club.crest, club.colorPair],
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
          "INSERT INTO conversations (club_id, kind, name, topic, created_at) VALUES ($1, 'public', $2, $3, clock_timestamp()) RETURNING id",
          [clubId, channel.name, "topic" in channel ? channel.topic : ""],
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
        for (const { seq, authorId, body, createdAt } of messages) {
          await client.query(
            "INSERT INTO messages (conversation_id, seq, author_id, client_msg_id, body, created_at) VALUES ($1, $2, $3, uuidv7(), $4, $5)",
            [
              conversationId,
              seq,
              ids.get(authorId),
              body.replace(/<([@#])([\w-]+)>/g, (_, kind, id) => `<${kind}${ids.get(id) ?? id}>`),
              new Date(Date.parse(createdAt) + shift),
            ],
          );
        }
        await client.query("UPDATE conversations SET last_seq = $1 WHERE id = $2", [messages.length, conversationId]);
      }
    }
    for (const memberId of memberIds) {
      await client.query("INSERT INTO club_members (club_id, profile_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
        clubId,
        memberId,
      ]);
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
