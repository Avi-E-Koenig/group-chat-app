/**
 * Keeps one channel's messages in step with Postgres, whatever happens to the hints on the way.
 *
 * Pure: it holds no timers, sockets or React. The caller feeds it events, and after each one asks
 * `nextFetch` whether to go to the server.
 *
 * Hints carry no content, so "buffering" them during a fetch only means remembering the highest
 * seq they mentioned. If that is still ahead of the cursor when the response lands, we fetch again.
 */
export type Sequenced = { id: string; seq: number };

export type ChannelState<Row extends Sequenced> = {
  /** In seq order, one per id. May hold rows past a gap, such as your own message just sent. */
  messages: readonly Row[];
  /** Every message up to here has arrived. Null until the first page loads. */
  cursor: number | null;
  /** The highest seq we have heard of. Ahead of the cursor means something is missing. */
  known: number;
  /** Set when hints may have been lost, so only the server can say what we missed. */
  stale: boolean;
  /** The fetch in progress, with `known` as it was when it started. */
  request: { known: number } | null;
};

export type ChannelEvent<Row extends Sequenced> =
  | { type: "hinted"; seq: number }
  /** Attached, reconnected or focused. */
  | { type: "resync" }
  /** Your own message, as the server stored it. */
  | { type: "sent"; row: Row }
  | { type: "requested" }
  /** `latestSeq` is the channel's newest seq, read in the same snapshot as the rows. */
  | { type: "received"; rows: readonly Row[]; latestSeq: number }
  | { type: "failed" };

export function openChannel<Row extends Sequenced>(): ChannelState<Row> {
  return { messages: [], cursor: null, known: 0, stale: true, request: null };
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

export function reduceChannel<Row extends Sequenced>(
  state: ChannelState<Row>,
  event: ChannelEvent<Row>,
): ChannelState<Row> {
  switch (event.type) {
    case "hinted":
      return { ...state, known: Math.max(state.known, event.seq) };

    case "resync":
      return { ...state, stale: true };

    case "sent": {
      const messages = merge(state.messages, [event.row]);
      return {
        ...state,
        messages,
        cursor: state.cursor === null ? null : advance(state.cursor, messages),
        known: Math.max(state.known, event.row.seq),
      };
    }

    case "requested":
      return { ...state, stale: false, request: { known: state.known } };

    case "failed":
      return { ...state, stale: true, request: null };

    case "received": {
      if (!state.request) return state;
      // Your own message can land before the first page does. If the page starts later than it, there may be
      // messages in between that nobody has fetched, so drop it: it comes back with the older history.
      const pageStart = state.cursor === null ? (event.rows[0]?.seq ?? 0) : 0;
      const kept = state.messages.filter(({ seq }) => seq >= pageStart);
      const messages = merge(kept, event.rows);
      // The first page starts wherever the server cut it, so it sets the cursor instead of extending it.
      const start = state.cursor ?? event.rows.at(-1)?.seq ?? event.latestSeq;
      // Hints follow commits, so the server's answer covers every hint from before the request.
      // Anything higher from back then was wrong, and keeping it would mean fetching forever.
      const heardSince = state.known > state.request.known ? state.known : 0;
      return {
        ...state,
        messages,
        cursor: advance(start, messages),
        known: Math.max(event.latestSeq, heardSince),
        request: null,
      };
    }
  }
}

function merge<Row extends Sequenced>(current: readonly Row[], incoming: readonly Row[]): readonly Row[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const row of incoming) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** Moves the cursor over rows that follow it directly, and stops at the first gap. */
function advance(cursor: number, messages: readonly Sequenced[]): number {
  let next = cursor;
  for (const { seq } of messages) if (seq === next + 1) next = seq;
  return next;
}
