import type { Row } from "./chat.ts";
import type { ThreadSummary } from "./threads.ts";

/** How many messages show on each side of the one that was asked for. */
export const WINDOW_SIDE = 25;

/** Around a message, or going on from a seq: the page before it, or after it and no further than `upTo`. */
export type WindowAt = { around: string } | { before: number } | { after: number; upTo?: number };

/** Unlike in a channel's pages, a message brings its thread's summary: the replies may be far away. */
export type WindowRow = Row & { thread?: ThreadSummary };

/**
 * Part of a channel without its replies, or of a thread with its first message. About the side that wasn't asked for, it
 * says nothing.
 */
export type WindowPage = {
  rows: WindowRow[];
  hasOlder: boolean;
  hasNewer: boolean;
  /** The channel's newest seq, so what comes later can be told from what is in the answer. */
  latestSeq: number;
};
