import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Row access lives in the migrations (`drizzle/*_access.sql`): policies, grants and the functions behind them.
 * A new table is unreachable for the app until it gets both.
 */

/** Milliseconds, because that's all JavaScript sees. */
const moment = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const id = () =>
  text("id")
    .primaryKey()
    .default(sql`uuidv7()::text`);
const createdAt = () => moment("created_at").notNull().defaultNow();

export const clubRole = pgEnum("club_role", ["owner", "admin", "member"]);
export const notificationKind = pgEnum("notification_kind", ["mention", "meetup_changed", "meetup_canceled", "reply"]);
/** "Everything" is the default, and has no row. */
export const channelLevel = pgEnum("channel_level", ["mentions", "muted"]);
export const conversationKind = pgEnum("conversation_kind", ["public", "private", "dm"]);

/** Everyone who appears in the app. For a real account the id is the auth user's; sample authors have no account. */
export const profiles = pgTable("profiles", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  avatarSeed: text("avatar_seed").notNull(),
  createdAt: createdAt(),
});

export const clubs = pgTable(
  "clubs",
  {
    id: id(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    crest: text("crest").notNull(),
    colorPair: text("color_pair").notNull(),
    /** Whoever has it can join. Members may see it, and the owner and admins replace it. */
    inviteCode: text("invite_code")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    createdAt: createdAt(),
  },
  (table) => [
    check("name_length", sql`length(btrim(${table.name})) between 1 and 60`),
    check("description_length", sql`length(${table.description}) <= 200`),
  ],
);

export const clubMembers = pgTable(
  "club_members",
  {
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    role: clubRole("role").notNull().default("member"),
    joinedAt: moment("joined_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.clubId, table.profileId] }),
    index().on(table.profileId),
    // At most one. A trigger makes sure that there is one.
    uniqueIndex("one_owner_per_club")
      .on(table.clubId)
      .where(sql`${table.role} = 'owner'`),
  ],
);

/** A public channel, a private channel or a DM. */
export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    kind: conversationKind("kind").notNull(),
    name: text("name"),
    topic: text("topic"),
    /** The channel a club starts with. It can't be deleted. */
    isMain: boolean("is_main").notNull().default(false),
    /** Null for a DM, for the sample channels, and once that account is gone. */
    createdBy: text("created_by").references(() => profiles.id, { onDelete: "set null" }),
    /** The newest message's seq. Locking this row is what makes seq gapless (ADR 0003). */
    lastSeq: integer("last_seq").notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    index().on(table.clubId),
    uniqueIndex("one_main_channel_per_club")
      .on(table.clubId)
      .where(sql`${table.isMain}`),
    // Only among public channels. A clash with a private one can't be reported, because that would reveal it.
    uniqueIndex("one_public_channel_per_name")
      .on(table.clubId, sql`lower(${table.name})`)
      .where(sql`${table.kind} = 'public'`),
    check("channel_name_length", sql`${table.name} is null or length(${table.name}) between 1 and 40`),
    check("topic_length", sql`length(${table.topic}) <= 200`),
    check("main_channel_is_public", sql`not ${table.isMain} or ${table.kind} = 'public'`),
    check("dms_have_no_name", sql`(${table.kind} = 'dm') = (${table.name} is null)`),
  ],
);

export const conversationMembers = pgTable(
  "conversation_members",
  {
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    joinedAt: moment("joined_at").notNull().defaultNow(),
    /**
     * How far they have read. A trigger starts it at the newest message, and only `access.mark_read` moves it. The
     * app can't select it: other members see this row, and what someone has read is their own business.
     */
    lastReadSeq: integer("last_read_seq").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.conversationId, table.profileId] }), index().on(table.profileId)],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    authorId: text("author_id")
      .notNull()
      .references(() => profiles.id),
    /** Chosen by the sender's client, so a retry finds the first attempt. */
    clientMsgId: uuid("client_msg_id").notNull(),
    body: text("body").notNull(),
    /**
     * Read after the lock is taken. The default `now()` is fixed when the transaction starts, so a send that
     * waited for the lock would get a later seq with an earlier time.
     */
    createdAt: moment("created_at")
      .notNull()
      .default(sql`clock_timestamp()`),
    editedAt: moment("edited_at"),
    /** A deleted message keeps its seq as a tombstone, and loses its text. */
    deletedAt: moment("deleted_at"),
    /** Goes up with every edit and the deletion, so an older copy that arrives late is recognized. */
    rev: integer("rev").notNull().default(0),
    /** The message this is a reply to, in the same channel. Threads are one level deep and only in channels (ADR 0010). */
    parentId: text("parent_id"),
  },
  (table) => [
    // Empty with photos only. The functions that write a message see to that.
    check(
      "body_length",
      sql`case when ${table.deletedAt} is null then length(${table.body}) <= 4000 else ${table.body} = '' end`,
    ),
    unique().on(table.conversationId, table.seq),
    unique().on(table.conversationId, table.authorId, table.clientMsgId),
    index().on(table.conversationId, table.createdAt, table.id),
    // For the key below: a parent from another channel is refused like one that doesn't exist.
    unique().on(table.conversationId, table.id),
    foreignKey({
      name: "parent_in_same_conversation",
      columns: [table.conversationId, table.parentId],
      foreignColumns: [table.conversationId, table.id],
    }),
    check("not_its_own_parent", sql`${table.parentId} <> ${table.id}`),
    index("messages_in_thread")
      .on(table.parentId, table.seq)
      .where(sql`${table.parentId} is not null`),
    // What `access.search_messages` looks through.
    index("messages_by_word")
      .using("gin", sql`access.search_words(${table.body})`)
      .where(sql`${table.deletedAt} is null`),
  ],
);

/**
 * Who hears about a thread: its first message's author, whoever replied and whoever a reply mentioned. Leaving the
 * channel ends it. Each sees only their own row, because how far someone has read is nobody else's business.
 */
export const threadMembers = pgTable(
  "thread_members",
  {
    /** The message that the thread hangs from. */
    threadId: text("thread_id").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").notNull(),
    /** A seq of the channel. It starts just before the reply that brought them in, so older ones aren't unread. */
    lastReadSeq: integer("last_read_seq").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.profileId] }),
    foreignKey({
      name: "thread_in_conversation",
      columns: [table.conversationId, table.threadId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete("cascade"),
    index().on(table.profileId, table.conversationId),
  ],
);

/** Someone's reaction to a message. It stays when they leave, like what they wrote. */
export const messageReactions = pgTable(
  "message_reactions",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    /** As for messages: read after the lock is taken, so the order is the one they came in. */
    createdAt: moment("created_at")
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.emoji, table.profileId] }),
    index().on(table.profileId),
    // The server knows which emoji there are. This only keeps out what can't be one.
    check("emoji_length", sql`octet_length(${table.emoji}) between 1 and 40`),
  ],
);

/**
 * Why someone should look at a message or a meet-up (ADR 0011). It points at the source and holds no text. Written only
 * by the functions that write those. Whether a message is still new follows from the read position. A meet-up has none,
 * so it has the time they saw it.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    /** The message's, so counting what's new needs no join. */
    seq: integer("seq"),
    meetupId: text("meetup_id").references(() => meetups.id, { onDelete: "cascade" }),
    seenAt: moment("seen_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique().on(table.recipientId, table.kind, table.messageId),
    // Another change to the same meet-up renews the row.
    unique().on(table.recipientId, table.meetupId),
    check("one_source", sql`num_nonnulls(${table.messageId}, ${table.meetupId}) = 1`),
    check("messages_have_a_seq", sql`(${table.messageId} is null) = (${table.seq} is null)`),
    index().on(table.meetupId),
    index().on(table.recipientId, table.conversationId, table.seq),
    // Their Activity, the newest first.
    index().on(table.recipientId, table.createdAt, table.id),
    index().on(table.messageId),
  ],
);

/**
 * A channel's meet-ups. Only the current one is ever shown: the next one, or the last one until someone plans another.
 * The start is a wall time and a zone. The exact moment is worked out on every read, so a change to a country's clock
 * rules can't leave an old one behind.
 */
export const meetups = pgTable(
  "meetups",
  {
    id: id(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    isCurrent: boolean("is_current").notNull().default(true),
    organizerId: text("organizer_id").references(() => profiles.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    place: text("place").notNull(),
    /** Whatever the club measures: a distance, chapters, a running time. */
    measure: text("measure").notNull(),
    startsLocal: timestamp("starts_local", { precision: 0, mode: "string" }).notNull(),
    timeZone: text("time_zone").notNull(),
    canceledReason: text("canceled_reason"),
    /** Goes up with every change, also to who is going. */
    rev: integer("rev").notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("one_current_meetup_per_channel")
      .on(table.conversationId)
      .where(sql`${table.isCurrent}`),
    index().on(table.conversationId),
    index().on(table.organizerId),
    check("meetup_title_length", sql`length(${table.title}) between 1 and 80`),
    check("meetup_place_length", sql`length(${table.place}) between 1 and 80`),
    check("meetup_measure_length", sql`length(${table.measure}) between 1 and 20`),
    check("meetup_reason_length", sql`length(${table.canceledReason}) between 1 and 200`),
    // Postgres reads short names like CET as a fixed offset, and browsers don't.
    check("meetup_time_zone", sql`${table.timeZone} = 'UTC' or ${table.timeZone} like '%/%'`),
  ],
);

/** Who is going, or went. */
export const meetupGoing = pgTable(
  "meetup_going",
  {
    meetupId: text("meetup_id")
      .notNull()
      .references(() => meetups.id, { onDelete: "cascade" }),
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: moment("created_at")
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [primaryKey({ columns: [table.meetupId, table.profileId] }), index().on(table.profileId)],
);

/**
 * A photo on its way into the storage (ADR 0009), in two versions. The browser may write to the `incoming` keys for
 * five minutes. The others are ours: whoever claims the upload gets new ones, noted here before anything is copied.
 * Written only by the `access` functions, and the app can't read it.
 */
export const uploads = pgTable(
  "uploads",
  {
    id: id(),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    fullType: text("full_type").notNull(),
    fullBytes: integer("full_bytes").notNull(),
    incomingFullKey: text("incoming_full_key").notNull(),
    fullKey: text("full_key"),
    previewType: text("preview_type").notNull(),
    previewBytes: integer("preview_bytes").notNull(),
    incomingPreviewKey: text("incoming_preview_key").notNull(),
    previewKey: text("preview_key"),
    claimedAt: moment("claimed_at"),
    /** Every check reads both files, so there are only so many. */
    claims: integer("claims").notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [
    check("full_type", sql`${table.fullType} in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')`),
    check("full_bytes", sql`${table.fullBytes} between 1 and 10485760`),
    check("preview_type", sql`${table.previewType} in ('image/jpeg', 'image/png', 'image/webp')`),
    check("preview_bytes", sql`${table.previewBytes} between 1 and 3145728`),
    index().on(table.uploaderId),
    index().on(table.conversationId),
    index().on(table.createdAt),
  ],
);

/**
 * A checked photo, with the id its upload had. It belongs to nobody but its uploader until a message takes it. Deleting
 * the row, also by cascade, queues its files. The app can't select the keys: links come from `access.photo_links`.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** Null until it is sent. */
    messageId: text("message_id"),
    /** Its place among the message's photos, from 0. */
    position: integer("position"),
    description: text("description"),
    /** Of the full size, in pixels. */
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    fullType: text("full_type").notNull(),
    fullBytes: integer("full_bytes").notNull(),
    fullKey: text("full_key").notNull(),
    previewType: text("preview_type").notNull(),
    previewBytes: integer("preview_bytes").notNull(),
    previewKey: text("preview_key").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    // With the conversation, so a photo can't end up in a message somewhere else.
    foreignKey({
      name: "message_in_same_conversation",
      columns: [table.conversationId, table.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete("cascade"),
    check("sent_photos_have_a_position", sql`(${table.messageId} is null) = (${table.position} is null)`),
    check("photo_position", sql`${table.position} between 0 and 3`),
    check("photo_description_length", sql`length(${table.description}) between 1 and 500`),
    unique().on(table.messageId, table.position),
    index().on(table.conversationId, table.messageId),
    index().on(table.uploaderId),
    index("unsent_attachments")
      .on(table.createdAt)
      .where(sql`${table.messageId} is null`),
  ],
);

/** Outbox for files to delete, written by triggers in the same transaction. A row goes once its file is gone for good. */
export const storageJobs = pgTable(
  "storage_jobs",
  {
    id: id(),
    key: text("key").notNull(),
    /** They take up space until then. */
    bytes: integer("bytes").notNull(),
    /** Cut off, because rounding could put it just after the run that follows at once. */
    dueAt: moment("due_at")
      .notNull()
      .default(sql`date_trunc('milliseconds', now())`),
    /** Until then something may still write the file again, so it is deleted a second time afterwards. */
    writableUntil: moment("writable_until"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.dueAt)],
);

/**
 * What each person has asked to upload on a day (UTC), and their part of the traffic. Deleting a photo doesn't give
 * anything back.
 */
export const photoDays = pgTable(
  "photo_days",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    photos: integer("photos").notNull().default(0),
    bytes: integer("bytes").notNull().default(0),
    traffic: integer("traffic").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.day] })],
);

/** The bytes we signed links for or read ourselves, by month (UTC). An estimate: a link can be used more than once. */
export const storageTraffic = pgTable("storage_traffic", {
  month: date("month").primaryKey(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
});

/** Of a link's page and of a message's card alike. The image is there with all of its columns, or not at all. */
const previewColumns = () => ({
  title: text("title"),
  description: text("description"),
  siteName: text("site_name"),
  imageKey: text("image_key"),
  imageType: text("image_type"),
  imageBytes: integer("image_bytes"),
  imageWidth: integer("image_width"),
  imageHeight: integer("image_height"),
});

/**
 * What our server found at a link, so that it fetches a page once however many people share it. The app can't read it:
 * it would tell that someone else has shared a link. The address may hold a secret, so there is only a hash of it.
 */
export const linkPreviews = pgTable(
  "link_previews",
  {
    /** Whoever started the fetch has it, and only they can store the result. */
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    urlHash: text("url_hash").notNull(),
    startedAt: moment("started_at")
      .notNull()
      .default(sql`clock_timestamp()`),
    /** Not for someone without allowance. Those who have some don't get their result, or its image would be missing. */
    wantsImage: boolean("wants_image").notNull(),
    /** Without a title there was nothing to show. */
    finishedAt: moment("finished_at"),
    ...previewColumns(),
  },
  (table) => [
    index().on(table.urlHash, table.startedAt),
    index().on(table.startedAt),
    check(
      "link_image_is_whole",
      sql`num_nulls(${table.imageKey}, ${table.imageType}, ${table.imageBytes}, ${table.imageWidth}, ${table.imageHeight}) in (0, 5)`,
    ),
    check("link_image_bytes", sql`${table.imageBytes} between 1 and 1048576`),
  ],
);

/**
 * The links each person had looked up in the past hour, for the limit. One that was known already counts the same, or
 * the limit would tell. Deleting the message doesn't give anything back.
 */
export const previewRequests = pgTable(
  "preview_requests",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    urlHash: text("url_hash").notNull(),
    at: moment("at").notNull().defaultNow(),
    /** Bytes of their daily allowance that are held for the card. 0 when there weren't enough, null when it's settled. */
    reserved: integer("reserved"),
    reservedOn: date("reserved_on"),
    /** The card and the hint are out, or there will be none. The sweep tries once more for the others. */
    isDone: boolean("is_done").notNull().default(false),
    isRetried: boolean("is_retried").notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.messageId, table.urlHash] }), index().on(table.at)],
);

/**
 * The card of a message's first link. It is a copy, with an image file of its own: one that is shared would show when it
 * was first stored, and so that someone else had the link before.
 */
export const messagePreviews = pgTable(
  "message_previews",
  {
    messageId: text("message_id")
      .primaryKey()
      .references(() => messages.id, { onDelete: "cascade" }),
    id: text("id")
      .notNull()
      .unique()
      .default(sql`gen_random_uuid()::text`),
    urlHash: text("url_hash").notNull(),
    /** Of the text it was made for. With any other text the card goes. */
    bodyHash: text("body_hash").notNull(),
    /** Not while its image is still being copied. */
    isShown: boolean("is_shown").notNull().default(false),
    createdAt: createdAt(),
    ...previewColumns(),
    title: text("title").notNull(),
  },
  (table) => [
    index().on(table.createdAt),
    check(
      "card_image_is_whole",
      sql`num_nulls(${table.imageKey}, ${table.imageType}, ${table.imageBytes}, ${table.imageWidth}, ${table.imageHeight}) in (0, 5)`,
    ),
  ],
);

/**
 * What may interrupt someone (ADR 0011). These are tables of their own, because clubmates can read the memberships.
 * Leaving deletes the row, so coming back starts at the default.
 */
export const channelLevels = pgTable(
  "channel_levels",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    /** A direct message can only be muted. */
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    level: channelLevel("level").notNull(),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.conversationId] }), index().on(table.conversationId)],
);

/** Every channel in the club behaves as muted. Direct messages don't. */
export const clubMutes = pgTable(
  "club_mutes",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    clubId: text("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.clubId] }), index().on(table.clubId)],
);

/** One window a day, by the clock in one zone. It crosses midnight when it ends before it starts. */
export const quietHours = pgTable(
  "quiet_hours",
  {
    profileId: text("profile_id")
      .primaryKey()
      .references(() => profiles.id, { onDelete: "cascade" }),
    starts: time("starts", { precision: 0 }).notNull(),
    ends: time("ends", { precision: 0 }).notNull(),
    timeZone: text("time_zone").notNull(),
  },
  (table) => [
    check("quiet_hours_have_a_length", sql`${table.starts} <> ${table.ends}`),
    // As for meet-ups.
    check("quiet_hours_time_zone", sql`${table.timeZone} = 'UTC' or ${table.timeZone} like '%/%'`),
  ],
);

/** Outbox for Ably work that must survive a crash after commit (ADR 0007). */
export const realtimeJobs = pgTable(
  "realtime_jobs",
  {
    id: id(),
    kind: text("kind").notNull(),
    profileId: text("profile_id").notNull(),
    payload: jsonb("payload").notNull().default({}),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
    doneAt: moment("done_at"),
  },
  (table) => [
    index()
      .on(table.createdAt)
      .where(sql`${table.doneAt} is null`),
  ],
);

/**
 * Who got live events in a month (UTC). Ably counts the same people, and more than 1,000 cost money. Written only by
 * `access.claim_live`, and the app can't read it.
 */
export const liveUsers = pgTable(
  "live_users",
  { month: date("month").notNull(), userId: text("user_id").notNull() },
  (table) => [primaryKey({ columns: [table.month, table.userId] })],
);
