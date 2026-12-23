import type { Row } from "./chat.ts";

/** What a message says about the thread that hangs from it. */
export type ThreadSummary = {
  count: number;
  /** Whoever replied, the latest first. */
  authorIds: string[];
  /** ISO 8601. */
  lastAt: string;
};

/** By the message they hang from. A deleted reply doesn't count, and a thread with only those has no summary. */
export function summarizeThreads(
  rows: readonly Pick<Row, "authorId" | "createdAt" | "deleted" | "parentId">[],
): Map<string, ThreadSummary> {
  const threads = new Map<string, ThreadSummary>();
  for (const { parentId, authorId, createdAt, deleted } of rows) {
    if (!parentId || deleted) continue;
    const { count = 0, authorIds = [] } = threads.get(parentId) ?? {};
    threads.set(parentId, {
      count: count + 1,
      authorIds: [authorId, ...authorIds.filter((id) => id !== authorId)],
      lastAt: createdAt,
    });
  }
  return threads;
}
