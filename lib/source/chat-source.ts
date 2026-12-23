import { hasReacted, type Reaction, setReaction } from "../domain/reactions.ts";
import {
  type Home,
  isOpen,
  NEW_CONTEXT,
  type Page,
  type Row,
  stubOf,
  type ThreadPage,
  type Unread,
} from "../domain/chat.ts";
import type { ChosenPhoto, PhotoRefusal, SentPhoto } from "../domain/photo.ts";
import type { LinkPreview } from "../domain/links.ts";
import type { WindowAt, WindowPage } from "../domain/window.ts";
import { summarizeThreads, type ThreadSummary } from "../domain/threads.ts";
import {
  type ChannelEvent,
  type ChannelState,
  hasOlder,
  nextFetch,
  nextRefresh,
  openChannel,
  reduceChannel,
} from "../realtime/reconcile/channel.ts";
import { type ActivityBackend, type ActivityStore, createActivity } from "./activity.ts";
import { type CardImagesBackend, type CardImagesStore, createCardImages } from "./card-images.ts";
import { type ClubsBackend, type ClubsStore, createClubs } from "./clubs.ts";
import { createDraft, type Draft, newMessage } from "./draft.ts";
import { NoAccess } from "./no-access.ts";
import { createPhotos, type NewPhoto, PhotoRefused, type PhotosBackend, type PhotoStore } from "./photos.ts";
import { createPresence, type PresenceBackend, type PresenceStore } from "./presence.ts";
import { createSearch, type SearchBackend, type SearchStore } from "./search.ts";
import { type ChannelNews, type OpenedThread, openThread } from "./thread.ts";
import { createUnread, type UnreadStore } from "./unread.ts";
import { type OpenedWindow, openWindow } from "./window.ts";

export { NoAccess };

/**
 * "offline" is this device having no network at all; "reconnecting" is only the live connection being down. "paused" is
 * having none this month, because too many people have.
 */
export type Connection = "connected" | "reconnecting" | "offline" | "paused";

/** What happens in a channel while it is open. Content never arrives this way: a hint only says "look again". */
export type BackendEvent =
  | { type: "hint"; seq: number }
  /** An earlier message was edited or deleted, or someone reacted to it. */
  | { type: "change"; seq: number }
  /** Something may have been missed: just attached, reconnected, or back in view. */
  | { type: "resync" }
  | { type: "connection"; state: Connection }
  | { type: "typing"; userId: string; parentId?: string; seconds?: number };

/** What happens in any of their channels, open or not. */
export type WatchEvent =
  /**
   * Something may be new: a message, a fresh connection, or the tab came back. `onlyNew` is a new message, so nothing
   * else has changed.
   */
  | { type: "changed"; onlyNew?: true }
  /** Their clubs, channels or role may have changed, and anything above may have too. */
  | { type: "clubs" }
  /** A meet-up in one of their channels was planned or changed. */
  | { type: "meetup" }
  /** On another device they changed what may interrupt them. */
  | { type: "settings" }
  /** They read this on another device. */
  | { type: "read"; channelId: string; seq: number }
  | { type: "thread"; channelId: string; threadId: string; seq: number };

/** The part that differs: the server and Ably for members, a store in the browser for guests. */
export type Backend = PresenceBackend &
  SearchBackend &
  PhotosBackend &
  ActivityBackend &
  CardImagesBackend & {
    viewerId: string;
    clubs: ClubsBackend;
    /**
     * `after: null` is the first page: the newest messages, back to the first unread one if that isn't too far. Replies are
     * stubs, here and in `fetchOlder`.
     * Throws `NoAccess` when the viewer isn't in the channel.
     */
    fetchMessages: (channelId: string, after: number | null) => Promise<Page>;
    /** The page just before a seq, or everything back to `from`. Throws `NoAccess` too. */
    fetchOlder: (channelId: string, before: number, from: number | null) => Promise<{ rows: Row[] }>;
    /** A message with all of its replies. Throws `NoAccess` when there is no such thread, or not for them. */
    fetchThread: (channelId: string, threadId: string) => Promise<ThreadPage>;
    /** Part of a channel, or of a thread. Throws `NoAccess` when what it starts from isn't there, or not for them. */
    fetchWindow: (channelId: string, threadId: string | undefined, at: WindowAt) => Promise<WindowPage>;
    /** Must store a `clientMsgId` once, however often it is sent. */
    send: (message: {
      channelId: string;
      clientMsgId: string;
      body: string;
      parentId?: string;
      photos?: ChosenPhoto[];
    }) => Promise<Row>;
    /** Both change the viewer's own message, and are safe to repeat. */
    edit: (message: { channelId: string; id: string; body: string }) => Promise<Row>;
    remove: (message: { channelId: string; id: string }) => Promise<Row>;
    /** Puts the viewer's reaction on, or takes it off. Safe to repeat. */
    react: (reaction: { channelId: string; id: string; emoji: string; on: boolean }) => Promise<Row>;
    connect: (channelId: string, listen: (event: BackendEvent) => void) => () => void;
    /** In the thread of this message, or else in the channel. */
    sendTyping: (channelId: string, parentId?: string) => void;
    /** Every channel they are in. */
    fetchUnread: () => Promise<Unread[]>;
    /** Moves the read position forward, never back. */
    markRead: (channelId: string, seq: number) => Promise<void>;
    /** The same in a thread. Nothing happens when they aren't in it. */
    markThreadRead: (channelId: string, threadId: string, seq: number) => Promise<void>;
    /** `follow` says which channels to listen to, and replaces the earlier list. */
    watch: (listen: (event: WatchEvent) => void) => { follow: (channelIds: string[]) => void; stop: () => void };
  };

export type ViewMessage = {
  /** Stays the same from "Sending…" to sent, so the row isn't replaced on screen. */
  key: string;
  /** Once it is stored. */
  id?: string;
  authorId: string;
  body: string;
  createdAt: string;
  state: "sent" | "sending" | "failed";
  edited: boolean;
  /** Only the place it had is left, without its text. */
  deleted: boolean;
  hiddenChannels?: string[];
  reactions?: Reaction[];
  photos?: SentPhoto[];
  /** Why its photos weren't taken, for one that failed. */
  refusal?: PhotoRefusal;
  preview?: LinkPreview;
  /** Left out while nobody has replied. */
  thread?: ThreadSummary;
  /** What it answers, for a reply that is still on its way. */
  parentId?: string;
};

export type ChannelView = {
  status: "loading" | "ready" | "no-access";
  /** Stored messages in order, then your own that are still on their way. */
  messages: ViewMessage[];
  /** Whether the channel goes back further than `messages`. */
  older: "none" | "more" | "loading" | "failed";
  /** Other people's loaded messages that haven't been on screen yet. */
  unread: number;
  /** Where the "New" line goes. It stays after they have read on. A null key means it's further back than what's loaded. */
  newFrom: { key: string | null; count: number } | null;
  connection: Connection;
  typing: string[];
};

/** For the messages of a channel, or of a thread. */
export type MessageHandlers = {
  send: (body: string, photos?: NewPhoto[]) => void;
  retry: (key: string) => void;
  discard: (key: string) => void;
  /** Change or erase one of their own. False when it didn't work, and then nothing has changed. */
  edit: (key: string, body: string) => Promise<boolean>;
  remove: (key: string) => Promise<boolean>;
  /** Shows at once, and is taken back when it didn't work. Then the answer is false. */
  react: (key: string, emoji: string, on: boolean) => Promise<boolean>;
  /** Call on every keystroke; it tells the others at most every two seconds. */
  typed: () => void;
};

export type OpenedChannel = MessageHandlers & {
  getView: () => ChannelView;
  /** Connects with the first listener and disconnects after the last. */
  subscribe: (listener: () => void) => () => void;
  loadOlder: () => void;
  /** Loads back to the "New" line. */
  loadNew: () => void;
  /** Call when the list changes or moves, with whether the newest message is on screen in a visible tab. */
  looked: (newestOnScreen: boolean) => void;
};

type Wish = { id: string; emoji: string; on: boolean; done: Promise<boolean> };

/** The one interface the screens talk to, for members and guests alike. */
export type ChatSource = {
  viewerId: string;
  clubs: ClubsStore;
  channel: (channelId: string) => OpenedChannel;
  /** By the message it hangs from. */
  thread: (channelId: string, threadId: string) => OpenedThread;
  /** A message among those around it, in the channel or in a thread. The channel's own list stays as it is. */
  window: (channelId: string, messageId: string, threadId?: string) => OpenedWindow;
  search: SearchStore;
  photos: PhotoStore;
  /** What was about the viewer, from all of their clubs. */
  activity: ActivityStore;
  cardImages: CardImagesStore;
  /** Writing to someone in the club for the first time. Once there is a conversation, `channel` has it all. */
  draft: (clubId: string, personId: string) => Draft;
  unread: UnreadStore;
  presence: PresenceStore;
};

const TYPING_SECONDS = 4;
const TYPING_EVERY_MS = 2000;
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

const openIds = ({ clubs }: Home) =>
  new Set(
    clubs.flatMap(({ channels, directMessages }) =>
      [...channels.filter(isOpen), ...directMessages].map(({ id }) => id),
    ),
  );

/** What Activity shows of them, and what they were told about them. */
const meetupsIn = ({ clubs }: Home) =>
  JSON.stringify(
    clubs.flatMap(({ channels }) =>
      channels.filter(isOpen).map(({ id, meetup }) => [id, meetup && { ...meetup, goingIds: null, rev: null }]),
    ),
  );

/** They saw it here a moment ago, which the server may not know yet. */
const hasNews = ({ clubs }: Home, channelId: string) =>
  clubs.some(({ channels }) => channels.some((item) => item.id === channelId && isOpen(item) && item.meetup?.news));

/** The one with someone who is still in the club. */
const directWith = ({ clubs }: Home, clubId: string, personId: string) =>
  clubs.find(({ id }) => id === clubId)?.directMessages.find((direct) => direct.personId === personId);

const isClosedIn = ({ clubs }: Home, channelId: string) =>
  clubs.some(({ directMessages }) => directMessages.some(({ id, personId }) => id === channelId && personId === null));

/** `home` is what the page was opened with. */
export function createChatSource(backend: Backend, home: Home): ChatSource {
  const channels = new Map<string, ReturnType<typeof openChannelView>>();
  /** By channel, then by the message they hang from. */
  const threads = new Map<string, Map<string, ReturnType<typeof openThread>>>();
  /** By channel, then by thread and message. */
  const windows = new Map<string, Map<string, OpenedWindow>>();
  const drafts = new Map<string, ReturnType<typeof createDraft>>();
  const clubs = createClubs(backend.viewerId, backend.clubs, home, (before) => {
    const now = clubs.store.getHome();
    settleDrafts(now);
    presence.follow();
    if (meetupsIn(before) !== meetupsIn(now)) activity.look();
    activity.refresh();
    const [had, has] = [openIds(before), openIds(now)];
    const closed = [...has].filter((id) => isClosedIn(now, id) && !isClosedIn(before, id));
    if (closed.length === 0 && had.size === has.size && [...had].every((id) => has.has(id))) return;
    unread.look();
    for (const [id, channel] of channels) {
      if (closed.includes(id)) channel.close();
      else if (has.has(id)) channel.lookAgain();
      else if (had.has(id)) {
        // They left, were taken out, or it's gone. Nothing of it stays in memory, not even what they were sending.
        channel.lose();
        channels.delete(id);
        threads.delete(id);
        windows.delete(id);
      }
    }
    for (const id of had) {
      if (has.has(id)) continue;
      unread.drop(id);
      search.drop(id);
      photos.drop(id);
      activity.drop(id);
      cardImages.drop(id);
    }
    for (const id of has) if (!had.has(id)) settle(id);
  });
  const isIn = (channelId: string) => openIds(clubs.store.getHome()).has(channelId);
  const search = createSearch(backend, isIn);
  const photos = createPhotos(backend);
  const activity = createActivity(backend, {
    isIn,
    isNew: (item) =>
      "row" in item
        ? unread.isNew(item.channelId, item.row)
        : !item.seen && hasNews(clubs.store.getHome(), item.channelId),
  });
  function settle(channelId: string) {
    search.settle(channelId);
    activity.settle(channelId);
  }
  const cardImages = createCardImages(backend);
  const presence = createPresence(backend, () => clubs.store.getHome().clubs.map(({ id }) => id));
  const unread = createUnread(backend, {
    onRead: (channelId, seq) => channels.get(channelId)?.readElsewhere(seq),
    onThreadRead: (channelId, threadId, seq) => threads.get(channelId)?.get(threadId)?.readElsewhere(seq),
    onClubs: () => void clubs.refresh(),
    onPositions: () => activity.refresh(),
    onActivity: () => activity.look(),
    isClosed: (channelId) => isClosedIn(clubs.store.getHome(), channelId),
  });

  function channelView(channelId: string) {
    let channel = channels.get(channelId);
    if (!channel)
      channels.set(
        channelId,
        (channel = openChannelView(
          backend,
          channelId,
          unread,
          photos,
          (rows) => {
            settle(channelId);
            clubs.meet(channelId, rows);
          },
          () => {
            search.drop(channelId);
            cardImages.drop(channelId);
            activity.drop(channelId);
            void clubs.refresh().then((isFresh) => isFresh && settle(channelId));
          },
          () => isClosedIn(clubs.store.getHome(), channelId),
        )),
      );
    return channel;
  }

  function threadView(channelId: string, threadId: string) {
    let inChannel = threads.get(channelId);
    if (!inChannel) threads.set(channelId, (inChannel = new Map()));
    let thread = inChannel.get(threadId);
    if (!thread) {
      const channel = channelView(channelId);
      const meet = (rows: Row[]) => clubs.meet(channelId, rows);
      thread = openThread(backend, channelId, threadId, { ...channel.forThreads, meet }, unread);
      inChannel.set(threadId, thread);
    }
    return thread;
  }

  function windowView(channelId: string, messageId: string, threadId?: string) {
    let inChannel = windows.get(channelId);
    if (!inChannel) windows.set(channelId, (inChannel = new Map()));
    const key = `${threadId ?? ""} ${messageId}`;
    let window = inChannel.get(key);
    if (!window) {
      const { forThreads } = channelView(channelId);
      const meet = (rows: Row[]) => clubs.meet(channelId, rows);
      window = openWindow(backend, channelId, threadId, messageId, { ...forThreads, meet });
      inChannel.set(key, window);
    }
    return window;
  }

  /** Whoever wrote first, and whether or not the answer got through: the conversation takes over what is unsent. */
  function settleDrafts(now: Home) {
    for (const [key, { clubId, personId, end }] of drafts) {
      const direct = directWith(now, clubId, personId);
      if (!direct && now.clubs.some(({ id, memberIds }) => id === clubId && memberIds.includes(personId))) continue;
      drafts.delete(key);
      const unsent = end();
      if (direct) channelView(direct.id).adopt(unsent);
    }
  }

  return {
    viewerId: backend.viewerId,
    unread: unread.store,
    presence: presence.store,
    clubs: clubs.store,
    channel: (channelId) => channelView(channelId).opened,
    thread: (channelId, threadId) => threadView(channelId, threadId).opened,
    window: windowView,
    search: search.store,
    photos: photos.store,
    activity: activity.store,
    cardImages: cardImages.store,
    draft(clubId, personId) {
      const key = `${clubId}/${personId}`;
      let entry = drafts.get(key);
      if (!entry) drafts.set(key, (entry = createDraft(backend.viewerId, clubId, personId, clubs.store)));
      return entry.draft;
    },
  };
}

/** Not a reply. */
const isOwn = ({ parentId }: Row) => !parentId;

type Reads = Pick<ReturnType<typeof createUnread>, "readUpTo" | "markRead" | "drop">;

function openChannelView(
  backend: Backend,
  channelId: string,
  reads: Reads,
  photos: ReturnType<typeof createPhotos>,
  meet: (rows: Row[]) => void,
  onRefused: () => void,
  /** Nothing happens in there any more, so there is nothing to listen to, and the server wouldn't allow it. */
  isClosed: () => boolean,
) {
  let state: ChannelState<Row> = openChannel();
  let noAccess = false;
  let connection: Connection = "connected";
  let older: "idle" | "loading" | "failed" = "idle";
  /** A jump to the "New" line wants everything back to this seq. */
  let olderTarget: number | null = null;
  /** How far they have read. Null until the first page says. */
  let readSeq: number | null = null;
  /** The "New" line comes after this seq. */
  let line: { after: number; count: number } | null = null;
  let pending: ViewMessage[] = [];
  /** Reactions on their way, by message and emoji: how the viewer wants theirs to be. */
  const wishes = new Map<string, Wish>();
  let failures = 0;
  /** Changes when the channel closes, so an answer from an earlier visit is ignored. */
  let visit = 0;
  /** When the others last heard that they are typing, by thread. The channel itself is "". */
  const lastTyped = new Map<string, number>();
  let disconnect: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** By thread and person, because someone can go from one to the other. */
  const typing = new Map<string, { userId: string; parentId?: string; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Set<() => void>();
  const followers = new Set<(news: ChannelNews) => void>();
  let view = buildView();

  function mine(row: Row) {
    return row.authorId === backend.viewerId ? row.clientMsgId : undefined;
  }
  /** Other people's loaded messages after a seq. Replies are for their thread to count. */
  function newAfter(seq: number) {
    return state.messages.filter(
      (row) => row.seq > seq && !row.parentId && row.authorId !== backend.viewerId && !row.deleted,
    );
  }

  function tellThreads(news: ChannelNews) {
    for (const listen of followers) listen(news);
  }

  function toView(row: Row): ViewMessage {
    const { id, authorId, body, createdAt, edited, deleted, hiddenChannels, preview } = row;
    const stored = { id, authorId, body, createdAt, edited, deleted, hiddenChannels, preview };
    return { ...stored, key: mine(row) ?? id, state: "sent", reactions: reactionsOf(row), photos: row.photos };
  }

  function reactionsOf(row: Row): Reaction[] | undefined {
    const wished = row.deleted ? [] : [...wishes.values()].filter(({ id }) => id === row.id);
    if (wished.length === 0) return row.reactions;
    return wished.reduce(
      (reactions, { emoji, on }) => setReaction(reactions, emoji, backend.viewerId, on),
      row.reactions ?? [],
    );
  }

  function findLine(): ChannelView["newFrom"] {
    if (!line || state.start === null) return null;
    if (state.start > line.after + 1) return { key: null, count: line.count };
    const first = newAfter(line.after)[0];
    return first ? { key: first.id, count: line.count } : null;
  }

  function buildView(): ChannelView {
    // Every seq counts for the cursor. Only here do the replies leave the channel, which keeps what they add up to: a
    // reply comes after its parent, so all of a loaded message's replies are loaded too.
    const summaries = summarizeThreads(state.messages);
    return {
      status: noAccess ? "no-access" : state.cursor === null ? "loading" : "ready",
      messages: [
        ...state.messages
          .filter(({ parentId }) => !parentId)
          .map((row) => ({ ...toView(row), thread: summaries.get(row.id) })),
        ...pendingIn(undefined),
      ],
      older: !hasOlder(state) ? "none" : older === "idle" ? "more" : older,
      unread: readSeq === null ? 0 : newAfter(readSeq).length,
      newFrom: findLine(),
      connection,
      typing: typingIn(undefined),
    };
  }

  /** In a thread, or else in the channel itself. */
  function pendingIn(threadId: string | undefined) {
    return pending.filter(({ parentId }) => parentId === threadId);
  }
  function typingIn(threadId: string | undefined) {
    return [...typing.values()].filter(({ parentId }) => parentId === threadId).map(({ userId }) => userId);
  }

  function changed() {
    view = buildView();
    for (const listener of listeners) listener();
    // They show some of the same things: what is on its way, reactions, typing and the connection.
    tellThreads({ type: "view" });
  }

  /** The hint can bring your message back before the send has answered, or without it ever answering. */
  function settlePending(rows: readonly Row[]) {
    const stored = new Set(rows.map(mine));
    for (const { key } of pending) if (stored.has(key)) photos.end(key);
    pending = pending.filter(({ key }) => !stored.has(key));
  }

  /** The server's answer to a change. Whole, so threads get it first, and of a reply the channel only keeps the stub. */
  function settle(row: Row, type: "sent" | "refreshed") {
    tellThreads({ type: "own", row });
    const kept = row.parentId ? stubOf(row) : row;
    if (type === "sent") return apply({ type, row: kept });
    // An open thread can go back further than what the channel has loaded.
    if (state.messages.some(({ id }) => id === row.id)) apply({ type, rows: [kept], ends: false });
    else changed();
  }

  function apply(event: ChannelEvent<Row>) {
    state = reduceChannel(state, event);
    // Not for replies: until their thread has the text, this is the only copy of it.
    settlePending(state.messages.filter(isOwn));
    lookAgain();
    changed();
    if ("rows" in event) tellThreads({ type: "rows", rows: event.rows });
  }

  function lookAgain() {
    void fetchIfNeeded();
    void refreshIfNeeded();
  }

  async function fetchIfNeeded() {
    const wanted = nextFetch(state);
    if (!wanted || !disconnect || noAccess || retryTimer !== undefined) return;
    state = reduceChannel(state, { type: "requested" });
    const asked = visit;
    try {
      const page = await backend.fetchMessages(channelId, wanted.after);
      if (asked !== visit) return;
      failures = 0;
      for (const { authorId, parentId } of page.rows) stopTyping(authorId, parentId);
      if (page.unread) {
        readSeq = Math.max(page.unread.readSeq, reads.readUpTo(channelId));
        const { count } = page.unread;
        line = count > 0 && readSeq < page.latestSeq ? { after: readSeq, count } : null;
      }
      apply({ type: "received", ...page });
      meet(page.rows);
      // A thread so busy that its replies take up the whole page.
      if (page.unread && !page.rows.some(isOwn)) void loadOlder();
    } catch (error) {
      if (asked !== visit) return;
      // `stale` means we were told to look again after asking, so a refusal may be out of date.
      const refused = error instanceof NoAccess && !state.stale;
      if (refused) {
        loseAccess();
        // The club may be gone for them too, and its name and people with it.
        return onRefused();
      }
      state = reduceChannel(state, { type: "failed" });
      if (error instanceof NoAccess) return void fetchIfNeeded();
      retryTimer = setTimeout(retryNow, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
      changed();
    }
  }

  /** Reads messages again that may have been edited or deleted. */
  async function refreshIfNeeded() {
    if (!disconnect || noAccess || retryTimer !== undefined) return;
    const wanted = nextRefresh(state, older === "loading");
    if (!wanted) return;
    state = reduceChannel(state, { type: "refreshing" });
    const asked = visit;
    try {
      for (let to = wanted.to; ;) {
        const { rows } = await backend.fetchOlder(channelId, to + 1, wanted.from);
        if (asked !== visit || noAccess) return;
        const ends = rows.length === 0 || rows[0]!.seq <= wanted.from;
        apply({ type: "refreshed", rows, ends });
        if (ends) return;
        to = rows[0]!.seq - 1;
      }
    } catch (error) {
      if (asked !== visit || noAccess) return;
      state = reduceChannel(state, { type: "refreshFailed" });
      // The ordinary fetch decides whether access is really gone.
      if (error instanceof NoAccess) return hear({ type: "resync" });
      retryTimer ??= setTimeout(retryNow, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
    }
  }

  async function loadOlder() {
    if (older === "loading" || noAccess || !disconnect || !hasOlder(state)) return;
    const asked = visit;
    older = "loading";
    changed();
    try {
      for (let done = false; !done;) {
        const before = state.start!;
        const { rows } = await backend.fetchOlder(channelId, before, olderTarget);
        if (asked !== visit || noAccess) return;
        const isFar = olderTarget === null ? rows.some(isOwn) : rows.length > 0 && rows[0]!.seq <= olderTarget;
        done = isFar || rows.length === 0 || rows[0]!.seq === 1;
        if (done) older = "idle";
        apply({ type: "older", before, rows });
      }
      olderTarget = null;
    } catch (error) {
      if (asked !== visit || noAccess) return;
      older = "failed";
      olderTarget = null;
      changed();
      void refreshIfNeeded();
      // The ordinary fetch decides whether access is really gone.
      if (error instanceof NoAccess) hear({ type: "resync" });
    }
  }

  function forget() {
    state = openChannel();
    older = "idle";
    olderTarget = null;
    readSeq = null;
    line = null;
  }

  /** Everything goes, not only the stored messages: none of it is theirs to see any more. */
  function loseAccess() {
    noAccess = true;
    forget();
    reads.drop(channelId);
    photos.drop(channelId);
    pending = [];
    wishes.clear();
    stopAllTyping();
    changed();
    tellThreads({ type: "lost" });
  }

  function retryNow() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    lookAgain();
  }

  const typingKey = (userId: string, parentId = "") => `${parentId} ${userId}`;
  function stopTyping(userId: string, parentId?: string) {
    const key = typingKey(userId, parentId);
    clearTimeout(typing.get(key)?.timer);
    typing.delete(key);
  }
  function stopAllTyping() {
    for (const { userId, parentId } of [...typing.values()]) stopTyping(userId, parentId);
  }

  function hear(event: BackendEvent) {
    // Until we know access is back, nothing that happens in there is theirs to see.
    if (noAccess && event.type !== "resync" && event.type !== "connection") return;
    switch (event.type) {
      case "hint":
        return apply({ type: "hinted", seq: event.seq });
      case "change":
        apply({ type: "changed", seq: event.seq });
        return tellThreads({ type: "changed", seq: event.seq });
      case "resync":
        // Access may have come back, and there's no reason to sit out the rest of a backoff.
        noAccess = false;
        state = reduceChannel(state, { type: "resync" });
        retryNow();
        changed();
        return tellThreads({ type: "resync" });
      case "connection":
        connection = event.state;
        return changed();
      case "typing": {
        const { userId, parentId, seconds = TYPING_SECONDS } = event;
        if (userId === backend.viewerId) return;
        stopTyping(userId, parentId);
        const timer = setTimeout(() => {
          stopTyping(userId, parentId);
          changed();
        }, seconds * 1000);
        typing.set(typingKey(userId, parentId), { userId, parentId, timer });
        return changed();
      }
    }
  }

  async function deliver(message: ViewMessage) {
    const update = (state: ViewMessage["state"], refusal?: PhotoRefusal) => {
      pending = pending.map((item) => (item.key === message.key ? { ...item, state, refusal } : item));
      changed();
    };
    update("sending");
    const sentDuring = visit;
    try {
      const { key: clientMsgId, body, parentId } = message;
      const chosen = message.photos && (await photos.upload(clientMsgId));
      const row = await backend.send({
        ...{ channelId, clientMsgId, body },
        ...(parentId !== undefined && { parentId }),
        ...(chosen && { photos: chosen }),
      });
      // Gone from the list if access was lost meanwhile. Then the answer mustn't bring it back.
      if (!pending.some(({ key }) => key === message.key)) return;
      pending = pending.filter(({ key }) => key !== message.key);
      photos.end(message.key);
      // After closing, the next visit loads it with everything else, once access is confirmed. One that is open already
      // may have loaded before this was stored.
      if (sentDuring !== visit || !disconnect) {
        changed();
        return askAgain();
      }
      settle({ ...row, clientMsgId: message.key }, "sent");
    } catch (error) {
      if (error instanceof NoAccess) photos.forget(message.key);
      update("failed", error instanceof PhotoRefused ? error.refusal : undefined);
      if (error instanceof NoAccess && sentDuring === visit) askAgain();
    }
  }

  async function change(row: Row | undefined, request: (id: string) => Promise<Row>): Promise<boolean> {
    if (!row) return false;
    const asked = visit;
    try {
      const changedRow = await request(row.id);
      if (asked === visit && !noAccess) settle({ ...changedRow, clientMsgId: row.clientMsgId }, "refreshed");
      return true;
    } catch (error) {
      if (error instanceof NoAccess && asked === visit) askAgain();
      return false;
    }
  }

  /**
   * One request at a time for each emoji, so the last press wins, whatever order the answers would come in. That goes on
   * when they leave the channel and come back meanwhile.
   */
  async function sendReaction(wish: Wish, wishKey: string): Promise<boolean> {
    for (;;) {
      const { on } = wish;
      let row: Row | null = null;
      let refused = false;
      try {
        row = await backend.react({ channelId, id: wish.id, emoji: wish.emoji, on });
      } catch (error) {
        refused = error instanceof NoAccess;
      }
      // Gone if access was lost meanwhile.
      if (wishes.get(wishKey) !== wish) return false;
      // Also after a failure, which may have reached the server.
      if (wish.on !== on && !refused) continue;
      wishes.delete(wishKey);
      if (row && state.cursor !== null) settle(row, "refreshed");
      else changed();
      if (refused) askAgain();
      // Someone else may have taken the last place.
      return row !== null && (!on || hasReacted(row.reactions ?? [], wish.emoji, backend.viewerId));
    }
  }

  /** Perhaps something in here has changed and the notice got lost. The ordinary fetch decides. */
  function askAgain() {
    if (disconnect && !noAccess) hear({ type: "resync" });
  }

  /** What can be done with messages, in the channel or in one of its threads. `rows` is what is loaded there. */
  const actionsIn = (rows: () => readonly Row[], threadId?: string): MessageHandlers => ({
    send(text, added = []) {
      const body = text.trim();
      if (!body && added.length === 0) return;
      const message = newMessage(backend.viewerId, body, threadId);
      if (added.length > 0) message.photos = photos.start(channelId, message.key, added);
      pending = [...pending, message];
      lastTyped.delete(threadId ?? "");
      void deliver(message);
    },

    retry(key) {
      const message = pending.find((item) => item.key === key);
      if (message?.state === "failed") void deliver(message);
    },

    discard(key) {
      if (!pending.some((item) => item.key === key && item.state === "failed")) return;
      pending = pending.filter((item) => item.key !== key);
      photos.end(key);
      changed();
    },

    edit(key, text) {
      const own = rows().find((row) => mine(row) === key);
      return change(own, (id) => backend.edit({ channelId, id, body: text.trim() }));
    },
    remove(key) {
      // The owner and admins may delete anyone's.
      const any = rows().find((row) => (mine(row) ?? row.id) === key);
      return change(any, (id) => backend.remove({ channelId, id }));
    },

    react(key, emoji, on) {
      const row = rows().find((item) => (mine(item) ?? item.id) === key);
      if (!row || row.deleted) return Promise.resolve(false);
      const wishKey = `${row.id} ${emoji}`;
      const current = wishes.get(wishKey);
      if (current) {
        current.on = on;
        changed();
        return current.done;
      }
      const wish: Wish = { id: row.id, emoji, on, done: Promise.resolve(false) };
      wishes.set(wishKey, wish);
      changed();
      return (wish.done = sendReaction(wish, wishKey));
    },

    typed() {
      const place = threadId ?? "";
      if (Date.now() - (lastTyped.get(place) ?? -Infinity) < TYPING_EVERY_MS) return;
      lastTyped.set(place, Date.now());
      backend.sendTyping(channelId, threadId);
    },
  });

  const opened: OpenedChannel = {
    getView: () => view,

    subscribe(listener) {
      listeners.add(listener);
      if (!disconnect) {
        // Set before connecting: a backend may report straight away.
        disconnect = () => {};
        const opened = visit;
        if (!isClosed()) disconnect = backend.connect(channelId, (event) => opened === visit && hear(event));
        hear({ type: "resync" });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || !disconnect) return;
        disconnect();
        disconnect = null;
        clearTimeout(retryTimer);
        retryTimer = undefined;
        stopAllTyping();
        // Start fresh next time: access may be gone by then, and old messages would show until we knew.
        visit++;
        forget();
        view = buildView();
      };
    },

    loadOlder: () => void loadOlder(),

    loadNew() {
      if (!line || state.start === null || state.start <= line.after + 1) return;
      olderTarget = Math.max(1, line.after + 1 - NEW_CONTEXT);
      void loadOlder();
    },

    looked(newestOnScreen) {
      if (readSeq === null || state.cursor === null) return;
      if (newestOnScreen) {
        const moved = state.cursor > readSeq;
        readSeq = Math.max(readSeq, state.cursor);
        if (readSeq > 0) reads.markRead(channelId, readSeq);
        if (moved) changed();
      } else {
        // Something came in while they weren't looking. Their old line is behind them, so it moves here.
        const count = newAfter(readSeq).length;
        if (count === 0 || (line && line.after >= readSeq)) return;
        line = { after: readSeq, count };
        changed();
      }
    },

    ...actionsIn(() => state.messages.filter(isOwn)),
  };

  return {
    opened,
    forThreads: {
      follow(listen: (news: ChannelNews) => void) {
        const stop = opened.subscribe(() => {});
        followers.add(listen);
        return () => {
          followers.delete(listen);
          stop();
        };
      },
      getConnection: () => connection,
      toView,
      pendingIn,
      typingIn,
      settlePending,
      actionsIn,
      askAgain,
    },
    /** For good: whatever is still on its way is ignored, and coming back starts with a new view. */
    lose() {
      visit++;
      loseAccess();
    },
    /** The other person left: it can still be read, and nothing is listened to any more. */
    close() {
      if (!disconnect) return;
      disconnect();
      disconnect = () => {};
      connection = "connected";
      stopAllTyping();
      hear({ type: "resync" });
    },
    /**
     * Messages written before the conversation existed. One after the other, so they keep their order, and under the
     * same keys, so one that had arrived already isn't stored twice.
     */
    async adopt(messages: ViewMessage[]) {
      pending = [...pending, ...messages];
      changed();
      for (const message of messages) {
        if (message.state === "sending" && pending.some(({ key }) => key === message.key)) await deliver(message);
      }
    },
    /** A mention may be of a channel that they can see now, or can't any more. */
    lookAgain: () => disconnect && hear({ type: "resync" }),
    /** They read up to here on another device. */
    readElsewhere(seq: number) {
      if (readSeq === null || seq <= readSeq) return;
      readSeq = seq;
      changed();
    },
  };
}
