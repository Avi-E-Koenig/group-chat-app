/**
 * Keeps one channel's messages in step with Postgres, whatever happens to the hints on the way.
 *
 * Pure: it holds no timers, sockets or React. The caller feeds it events, and after each one asks
 * `nextFetch` whether to go to the server.
 *
 * Hints carry no content, so "buffering" them during a fetch only means remembering the highest
 * seq they mentioned. If that is still ahead of the cursor when the response lands, we fetch again.
 */
/** `rev` goes up whenever a message is edited or deleted. */
export type Sequenced = { id: string; seq: number; rev: number };

export type ChannelState<Row extends Sequenced> = {
  /** In seq order, one per id. May hold rows past a gap, such as your own message just sent. */
  messages: readonly Row[];
  /** Where the loaded messages begin; anything earlier is older history. Null until the first page loads. */
  start: number | null;
  /** Every message from `start` up to here has arrived. Null until the first page loads. */
  cursor: number | null;
  /** The highest seq we have heard of. Ahead of the cursor means something is missing. */
  known: number;
  /** Set when hints may have been lost, so only the server can say what we missed. */
  stale: boolean;
  /** The fetch in progress, with the highest seq heard while it runs. */
  request: { heard: number } | null;
  /** What may have changed since it was loaded: everything, or these seqs. Some of them may not be loaded yet. */
  outdated: { all: boolean; seqs: readonly number[] };
  /** The refetch of changed messages in progress. */
  refreshing: { from: number; to: number } | null;
};

export type ChannelEvent<Row extends Sequenced> =
  | { type: "hinted"; seq: number }
  /** An earlier message was edited or deleted. */
  | { type: "changed"; seq: number }
  /** Attached, reconnected or focused. */
  | { type: "resync" }
  /** Your own message, as the server stored it. */
  | { type: "sent"; row: Row }
  | { type: "requested" }
  /** `latestSeq` is the channel's newest seq, read in the same snapshot as the rows. */
  | { type: "received"; rows: readonly Row[]; latestSeq: number }
  /** The rows just before `before`, up to a page of them. None means the channel begins there. */
  | { type: "older"; before: number; rows: readonly Row[] }
  | { type: "failed" }
  | { type: "refreshing" }
  /** Messages read again, or your own just after you changed it. */
  | { type: "refreshed"; rows: readonly Row[]; ends: boolean }
  | { type: "refreshFailed" };

export function openChannel<Row extends Sequenced>(): ChannelState<Row> {
  return {
    messages: [],
    start: null,
    cursor: null,
    known: 0,
    stale: true,
    request: null,
    outdated: NOTHING,
    refreshing: null,
  };
}
const NOTHING = { all: false, seqs: [] };

/**
 * The loaded messages to read again, if any. Waits for pages that are on their way (`busy` when an older one is),
 * because those may have been read before the change and would bring the old text back into view.
 */
export function nextRefresh(state: ChannelState<Sequenced>, busy: boolean): { from: number; to: number } | null {
  const { start, messages, outdated } = state;
  if (busy || state.request || state.refreshing || start === null || messages.length === 0) return null;
  const newest = messages.at(-1)!.seq;
  if (outdated.all) return { from: start, to: newest };
  const loaded = outdated.seqs.filter((seq) => seq >= start && seq <= newest);
  return loaded.length > 0 ? { from: Math.min(...loaded), to: Math.max(...loaded) } : null;
}

/**
 * The fetch to make now, if any. `after: null` asks for the newest page, and a number for the rows
 * that follow it, oldest first. After a failure it asks again at once; backing off is the caller's job.
 */
export function nextFetch(state: ChannelState<Sequenced>): { after: number | null } | null {
  if (state.request) return null;
  const behind = state.cursor === null || state.known > state.cursor;
  return state.stale || behind ? { after: state.cursor } : null;
}

/** Whether the channel goes back further than what is loaded. Seqs count from 1 without gaps. */
export const hasOlder = (state: ChannelState<Sequenced>): boolean => state.start !== null && state.start > 1;

export function reduceChannel<Row extends Sequenced>(
  state: ChannelState<Row>,
  event: ChannelEvent<Row>,
): ChannelState<Row> {
  switch (event.type) {
    case "hinted":
      return hear(state, event.seq);

    case "resync":
      return { ...state, stale: true, outdated: { ...state.outdated, all: true } };

    case "changed":
      // It may also be the first we hear of the message at all.
      return {
        ...hear(state, event.seq),
        outdated: { ...state.outdated, seqs: [...state.outdated.seqs, event.seq] },
      };

    case "refreshing": {
      const refreshing = nextRefresh(state, false);
      if (!refreshing) return state;
      // Earlier ones will be up to date when they load. Later ones might not: the late answer to a send holds the
      // message as it was when it was sent.
      const seqs = state.outdated.seqs.filter((seq) => seq > refreshing.to);
      return { ...state, outdated: { all: false, seqs }, refreshing };
    }

    case "refreshed": {
      const { start } = state;
      if (start === null) return state;
      const messages = merge(
        state.messages,
        event.rows.filter(({ seq }) => seq >= start),
      );
      return { ...state, messages, refreshing: event.ends ? null : state.refreshing };
    }

    case "refreshFailed":
      return { ...state, outdated: { ...state.outdated, all: true }, refreshing: null };

    case "sent": {
      // A slow confirmation can arrive after a page that starts later than your message.
      if (state.start !== null && event.row.seq < state.start) return state;
      const messages = merge(state.messages, [event.row]);
      const cursor = state.cursor === null ? null : advance(state.cursor, messages);
      return { ...hear(state, event.row.seq), messages, cursor };
    }

    case "requested":
      return { ...state, stale: false, request: { heard: 0 } };

    case "failed":
      return { ...state, stale: true, request: null };

    case "older":
      // An answer to a question from before the list changed would leave a hole.
      if (state.start !== event.before) return state;
      return { ...state, messages: merge(state.messages, event.rows), start: event.rows[0]?.seq ?? 1 };

    case "received": {
      if (!state.request) return state;
      // The first page starts wherever the server cut it. If your own message landed earlier than that, there
      // may be others in between that nobody has fetched, so drop it: it comes back with the older history.
      const start = state.start ?? event.rows[0]?.seq ?? event.latestSeq + 1;
      const messages = merge(
        state.messages.filter(({ seq }) => seq >= start),
        event.rows,
      );
      return {
        ...state,
        messages,
        start,
        cursor: advance(state.cursor ?? start - 1, messages),
        // Hints follow commits, so the server's answer covers everything heard before the request. A higher
        // seq from back then was wrong, and keeping it would mean fetching forever.
        known: Math.max(event.latestSeq, state.request.heard),
        request: null,
      };
    }
  }
}

function hear<Row extends Sequenced>(state: ChannelState<Row>, seq: number): ChannelState<Row> {
  return {
    ...state,
    known: Math.max(state.known, seq),
    request: state.request && { heard: Math.max(state.request.heard, seq) },
  };
}

function merge<Row extends Sequenced>(current: readonly Row[], incoming: readonly Row[]): readonly Row[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) {
    const held = byId.get(row.id);
    // Answers can overtake each other. The copy with more changes in it is the newer one. Written so that a row
    // without `rev`, from a server that was rolled back, still counts.
    if (!held || !(held.rev > row.rev)) byId.set(row.id, row);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** Moves the cursor over rows that follow it directly, and stops at the first gap. */
function advance(cursor: number, messages: readonly Sequenced[]): number {
  let next = cursor;
  for (const { seq } of messages) if (seq === next + 1) next = seq;
  return next;
}
