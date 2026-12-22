import { asc, eq, sql } from "drizzle-orm";
import type { Club, Person } from "../domain/chat.ts";
import type { Tx } from "./client.ts";
import { clubMembers, clubs, conversations, profiles } from "./schema.ts";

/** The user's first club with the channels they have joined, or null. Moving between clubs comes in stage 3. */
export async function readClub(tx: Tx): Promise<{ club: Club; people: Person[] } | null> {
  // RLS leaves only clubs the user is in.
  const [club] = await tx.select().from(clubs).orderBy(asc(clubs.createdAt), asc(clubs.id)).limit(1);
  if (!club) return null;

  const members = await tx
    .select({ id: clubMembers.profileId })
    .from(clubMembers)
    .where(eq(clubMembers.clubId, club.id))
    .orderBy(asc(clubMembers.joinedAt), asc(clubMembers.profileId));

  const channels = await tx
    .select({
      id: conversations.id,
      kind: conversations.kind,
      name: sql<string>`${conversations.name}`,
      topic: conversations.topic,
    })
    .from(conversations)
    .where(
      sql`${conversations.clubId} = ${club.id} and ${conversations.kind} <> 'dm' and access.in_conversation(${conversations.id})`,
    )
    .orderBy(asc(conversations.createdAt), asc(conversations.id));

  const people = await tx
    .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
    .from(profiles);

  return {
    club: {
      id: club.id,
      name: club.name,
      crest: club.crest,
      colorPair: club.colorPair,
      memberIds: members.map(({ id }) => id),
      channels: channels.map(({ id, kind, name, topic }) => ({
        id,
        isPrivate: kind === "private",
        name,
        topic: topic ?? "",
      })),
    },
    people,
  };
}
