import { asc, ne, sql } from "drizzle-orm";
import type { Club, Person } from "../domain/chat.ts";
import type { Tx } from "./client.ts";
import { clubMembers, clubs, conversationMembers, conversations, profiles } from "./schema.ts";

/** Every club the user is in, each with the channels they have joined and the public ones they haven't. */
export async function readClubs(tx: Tx): Promise<{ clubs: Club[]; people: Person[] }> {
  // RLS leaves only clubs the user is in.
  const rows = await tx
    .select({
      id: clubs.id,
      name: clubs.name,
      crest: clubs.crest,
      colorPair: clubs.colorPair,
      memberIds: sql<string[]>`array(
        select ${clubMembers.profileId} from ${clubMembers}
        where ${clubMembers.clubId} = ${clubs.id}
        order by ${clubMembers.joinedAt}, ${clubMembers.profileId}
      )`,
    })
    .from(clubs)
    .orderBy(asc(clubs.createdAt), asc(clubs.id));

  const channels = await tx
    .select({
      id: conversations.id,
      clubId: conversations.clubId,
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
    .where(ne(conversations.kind, "dm"))
    .orderBy(asc(conversations.createdAt), asc(conversations.id));

  const people = await tx
    .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
    .from(profiles);

  return {
    clubs: rows.map((club) => {
      const own = channels.filter(({ clubId }) => clubId === club.id);
      return {
        ...club,
        channels: own
          .filter(({ joined }) => joined)
          .map(({ id, kind, name, topic, memberIds }) => ({
            id,
            isPrivate: kind === "private",
            name,
            topic: topic ?? "",
            memberIds,
          })),
        unjoined: own.filter(({ joined }) => !joined).map(({ id, name }) => ({ id, name, isPrivate: false })),
      };
    }),
    people,
  };
}
