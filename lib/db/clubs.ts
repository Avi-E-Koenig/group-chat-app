import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Club, Person } from "../domain/chat.ts";
import type { Tx } from "./client.ts";
import { clubMembers, clubs, conversationMembers, conversations, profiles } from "./schema.ts";

/** The user's first club, or null, with the channels they have joined and the public ones they haven't. Moving between clubs comes in stage 3. */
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
      joined: sql<boolean>`access.in_conversation(${conversations.id})`,
      memberIds: sql<string[]>`array(
        select ${conversationMembers.profileId} from ${conversationMembers}
        where ${conversationMembers.conversationId} = ${conversations.id}
        order by ${conversationMembers.joinedAt}, ${conversationMembers.profileId}
      )`,
    })
    .from(conversations)
    // RLS leaves out private channels they aren't in.
    .where(and(eq(conversations.clubId, club.id), ne(conversations.kind, "dm")))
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
      channels: channels
        .filter(({ joined }) => joined)
        .map(({ id, kind, name, topic, memberIds }) => ({
          id,
          isPrivate: kind === "private",
          name,
          topic: topic ?? "",
          memberIds,
        })),
      unjoined: channels.filter(({ joined }) => !joined).map(({ id, name }) => ({ id, name, isPrivate: false })),
    },
    people,
  };
}
