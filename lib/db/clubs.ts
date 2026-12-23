import { asc, desc, eq, ne, type SQL, sql } from "drizzle-orm";
import type { GivenRole, Home, Role } from "../domain/chat.ts";
import type { ClubDetails, Entry, Refusal } from "../domain/club.ts";
import type { Level } from "../domain/notify.ts";
import type { Tx } from "./client.ts";
import { readMeetups } from "./meetups.ts";
import { readQuietHours } from "./notify.ts";
import {
  channelLevels,
  clubMembers,
  clubMutes,
  clubs,
  conversationMembers,
  conversations,
  messages,
  profiles,
} from "./schema.ts";

const staff = (role: Role) => sql`
  select ${clubMembers.profileId} from ${clubMembers}
  where ${clubMembers.clubId} = ${clubs.id} and ${clubMembers.role} = ${role}
  order by ${clubMembers.profileId}`;

/** RLS leaves only the user's own. */
const level = sql<Exclude<Level, "everything"> | null>`(
  select ${channelLevels.level} from ${channelLevels} where ${channelLevels.conversationId} = ${conversations.id}
)`;

/** Every club the user is in, each with the channels they have joined and the public ones they haven't. */
export async function readClubs(tx: Tx): Promise<Home> {
  // RLS leaves only clubs the user is in.
  const rows = await tx
    .select({
      id: clubs.id,
      name: clubs.name,
      description: clubs.description,
      crest: clubs.crest,
      colorPair: clubs.colorPair,
      inviteCode: clubs.inviteCode,
      role: sql<Role>`(
        select ${clubMembers.role} from ${clubMembers}
        where ${clubMembers.clubId} = ${clubs.id} and ${clubMembers.profileId} = access.me()
      )`,
      memberIds: sql<string[]>`array(
        select ${clubMembers.profileId} from ${clubMembers}
        where ${clubMembers.clubId} = ${clubs.id}
        order by ${clubMembers.joinedAt}, ${clubMembers.profileId}
      )`,
      ownerId: sql<string | null>`(${staff("owner")})`,
      adminIds: sql<string[]>`array(${staff("admin")})`,
      isMuted: sql<boolean>`exists (select from ${clubMutes} where ${clubMutes.clubId} = ${clubs.id})`,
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
      isMain: conversations.isMain,
      createdBy: conversations.createdBy,
      joined: sql<boolean>`access.in_conversation(${conversations.id})`,
      memberIds: sql<string[]>`array(
        select ${conversationMembers.profileId} from ${conversationMembers}
        where ${conversationMembers.conversationId} = ${conversations.id}
        order by ${conversationMembers.joinedAt}, ${conversationMembers.profileId}
      )`,
      level,
    })
    .from(conversations)
    // RLS leaves out private channels they aren't in.
    .where(ne(conversations.kind, "dm"))
    .orderBy(asc(conversations.createdAt), asc(conversations.id));

  const directMessages = await tx
    .select({
      id: conversations.id,
      clubId: conversations.clubId,
      personId: sql<string | null>`(
        select ${conversationMembers.profileId} from ${conversationMembers}
        where ${conversationMembers.conversationId} = ${conversations.id}
          and ${conversationMembers.profileId} <> access.me()
      )`,
      level,
    })
    .from(conversations)
    // RLS leaves only their own.
    .where(eq(conversations.kind, "dm"))
    .orderBy(
      desc(sql`(
        select ${messages.createdAt} from ${messages}
        where ${messages.conversationId} = ${conversations.id} and ${messages.seq} = ${conversations.lastSeq}
      )`),
      asc(conversations.id),
    );

  const meetups = await readMeetups(tx);

  const quietHours = await readQuietHours(tx);

  const people = await tx
    .select({ id: profiles.id, name: profiles.displayName, avatarSeed: profiles.avatarSeed })
    .from(profiles);

  return {
    clubs: rows.map(({ isMuted, ...club }) => {
      const own = channels.filter(({ clubId }) => clubId === club.id);
      return {
        ...club,
        ...(isMuted && { isMuted }),
        channels: own
          .filter(({ joined }) => joined)
          .map(({ id, kind, name, topic, isMain, createdBy, memberIds, level }) => ({
            id,
            isMain,
            createdBy,
            isPrivate: kind === "private",
            name,
            topic: topic ?? "",
            memberIds,
            ...(meetups.has(id) && { meetup: meetups.get(id) }),
            ...(level && { level }),
          })),
        unjoined: own
          .filter(({ joined }) => !joined)
          .map(({ id, name, topic, memberIds }) => ({
            id,
            name,
            topic: topic ?? "",
            isPrivate: false,
            members: memberIds.length,
          })),
        directMessages: directMessages
          .filter(({ clubId }) => clubId === club.id)
          .map(({ id, personId, level }) => ({ id, personId, ...(level && { level }) })),
      };
    }),
    people,
    ...(quietHours && { quietHours }),
  };
}

export const createClub = (tx: Tx, { name, description, crest, colorPair }: ClubDetails): Promise<Entry | null> =>
  enter(tx, sql`access.create_club(${name}, ${description}, ${crest}, ${colorPair})`);

/** Null for a code that doesn't work. Joining a club again changes nothing. */
export const joinClub = (tx: Tx, code: string): Promise<Entry | null> => enter(tx, sql`access.join_club(${code})`);

async function enter(tx: Tx, call: SQL): Promise<Entry | null> {
  const [row] = await run<{ club: string | null; refusal: Refusal | null }>(tx, sql`select * from ${call}`);
  if (!row) return null;
  return row.refusal ? { refusal: row.refusal } : { clubId: row.club! };
}

/** `clubId` only if they are in it already. */
export type Invite = Pick<ClubDetails, "name" | "crest" | "colorPair"> & { members: number; clubId: string | null };

export async function readInvite(tx: Tx, code: string): Promise<Invite | null> {
  const rows = await run<Invite>(
    tx,
    sql`
    select name, crest, color_pair as "colorPair", members, joined_club as "clubId" from access.preview_invite(${code})`,
  );
  return rows[0] ?? null;
}

/** Both are false for anyone who may not, and for a club that doesn't exist. */
export const editClub = (tx: Tx, clubId: string, { name, description, crest, colorPair }: ClubDetails) =>
  allowed(tx, sql`access.edit_club(${clubId}, ${name}, ${description}, ${crest}, ${colorPair})`);
export const resetInvite = (tx: Tx, clubId: string) => allowed(tx, sql`access.reset_invite(${clubId})`);

/** Drizzle can't know what comes back. */
const run = async <T>(tx: Tx, query: SQL) => ((await tx.execute(query)) as { rows: T[] }).rows;

async function allowed(tx: Tx, call: SQL): Promise<boolean> {
  const rows = await run<{ done: boolean }>(tx, sql`select ${call} as done`);
  return rows[0]!.done;
}

/** Everyone in a club the user is in, to tell them that it changed. */
export async function readMemberIds(tx: Tx, clubId: string): Promise<string[]> {
  const rows = await tx.select({ id: clubMembers.profileId }).from(clubMembers).where(eq(clubMembers.clubId, clubId));
  return rows.map(({ id }) => id);
}

/** `tell` is everyone whose clubs look different now, those who left included. */
export type ClubChange = { clubId: string; tell: string[] };

/** Leaving, or taking someone out. Null when they may not, or when there is no such club or person in it. */
export const removeFromClub = (tx: Tx, clubId: string, personId: string, resetLink: boolean) =>
  change(tx, sql`access.remove_from_club(${clubId}, ${personId}, ${resetLink})`);
/** Null for anyone but the owner. */
export const setRole = (tx: Tx, clubId: string, personId: string, role: GivenRole) =>
  change(tx, sql`access.set_role(${clubId}, ${personId}, ${role})`);
/** With everything in it. Null for anyone but the owner. */
export const deleteClub = (tx: Tx, clubId: string) => change(tx, sql`access.delete_club(${clubId})`);

async function change(tx: Tx, call: SQL): Promise<ClubChange | null> {
  const { rows } = (await tx.execute(sql`select * from ${call}`)) as { rows: { club: string; tell: string[] }[] };
  return rows[0] ? { clubId: rows[0].club, tell: rows[0].tell } : null;
}
