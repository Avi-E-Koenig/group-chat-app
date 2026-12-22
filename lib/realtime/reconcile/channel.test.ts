import { describe, expect, it } from "vitest";
import { type ChannelEvent, type Sequenced, nextFetch, nextRefresh, openChannel, reduceChannel } from "./channel";

const row = (seq: number): Sequenced => ({ id: `m_${seq}`, seq, rev: 0 });
const rows = (...seqs: number[]) => seqs.map(row);
const run = (...events: ChannelEvent<Sequenced>[]) => events.reduce(reduceChannel, openChannel<Sequenced>());
const seqs = (state: { messages: readonly Sequenced[] }) => state.messages.map(({ seq }) => seq);

const requested = { type: "requested" } as const;
const received = (latestSeq: number, ...page: number[]) =>
  ({ type: "received", rows: rows(...page), latestSeq }) as const;
const loaded = [requested, received(3, 1, 2, 3)];

describe("channel reconcile", () => {
  it("asks for the newest page first, then rests", () => {
    expect(nextFetch(run())).toEqual({ after: null });
    expect(nextFetch(run(...loaded))).toBeNull();
  });

  it("finds a message whose first news is an edit", () => {
    const state = run(requested, received(0), { type: "changed", seq: 1 });
    expect(nextFetch(state)).toEqual({ after: 0 });
  });

  it("remembers an edit of a message that isn't loaded yet", () => {
    const edited = run(...loaded, { type: "changed", seq: 4 }, { type: "changed", seq: 2 }, { type: "refreshing" });
    expect(edited.refreshing).toEqual({ from: 2, to: 2 });
    // The late answer to the send, from before the edit.
    const late = [{ type: "refreshed", rows: rows(2), ends: true } as const, { type: "sent", row: row(4) } as const];
    expect(nextRefresh(late.reduce(reduceChannel<Sequenced>, edited), false)).toEqual({ from: 4, to: 4 });
  });

  it("accepts rows from a server that doesn't count changes", () => {
    const old = { id: "m_1", seq: 1 } as Sequenced;
    expect(seqs(run(requested, { type: "received", rows: [old], latestSeq: 1 }))).toEqual([1]);
  });

  it("rests on an empty channel, and picks up its first message", () => {
    const empty = [requested, received(0)];
    expect(nextFetch(run(...empty))).toBeNull();
    expect(nextFetch(run(...empty, { type: "hinted", seq: 1 }))).toEqual({ after: 0 });
  });

  it("starts from a page that doesn't reach back to the first message", () => {
    const state = run(requested, received(42, 40, 41, 42));
    expect(state.cursor).toBe(42);
    expect(nextFetch(state)).toBeNull();
  });

  it("fetches from the cursor, not the hint, when a hint is skipped", () => {
    expect(nextFetch(run(...loaded, { type: "hinted", seq: 5 }))).toEqual({ after: 3 });
  });

  it("ignores a hint it already has", () => {
    expect(nextFetch(run(...loaded, { type: "hinted", seq: 2 }))).toBeNull();
  });

  it("never runs two fetches at once", () => {
    expect(nextFetch(run(...loaded, { type: "hinted", seq: 4 }, requested))).toBeNull();
  });

  it("fetches again for a hint that arrives during a fetch", () => {
    const state = run(requested, { type: "hinted", seq: 4 }, received(3, 1, 2, 3));
    expect(nextFetch(state)).toEqual({ after: 3 });
  });

  it("keeps going while the server has more pages", () => {
    const state = run(...loaded, { type: "resync" }, requested, received(9, 4, 5, 6));
    expect(nextFetch(state)).toEqual({ after: 6 });
  });

  it("shows your own message at once and still fills the gap before it", () => {
    const sent = run(...loaded, { type: "sent", row: row(5) });
    expect(seqs(sent)).toEqual([1, 2, 3, 5]);
    expect(sent.cursor).toBe(3);
    expect(nextFetch(sent)).toEqual({ after: 3 });

    const filled = [requested, received(5, 4, 5)].reduce(reduceChannel, sent);
    expect(seqs(filled)).toEqual([1, 2, 3, 4, 5]);
    expect(nextFetch(filled)).toBeNull();
  });

  it("leaves no hidden gap when you send before the first page loads", () => {
    const state = run(requested, { type: "sent", row: row(1) }, received(5, 3, 4, 5));
    expect(seqs(state)).toEqual([3, 4, 5]);
    expect(state.cursor).toBe(5);
  });

  it("leaves no hidden gap when your message is confirmed after a later page loads", () => {
    const state = run(requested, received(5, 3, 4, 5), { type: "sent", row: row(1) });
    expect(seqs(state)).toEqual([3, 4, 5]);
  });

  it("hears a real hint even after a wrong, higher one", () => {
    const state = run(...loaded, { type: "hinted", seq: 99 }, requested, { type: "hinted", seq: 4 }, received(3));
    expect(nextFetch(state)).toEqual({ after: 3 });
  });

  it("asks the server after a resync, even with nothing hinted", () => {
    expect(nextFetch(run(...loaded, { type: "resync" }))).toEqual({ after: 3 });
  });

  it("checks again when the connection drops during a fetch", () => {
    expect(nextFetch(run(requested, { type: "resync" }, received(3, 1, 2, 3)))).toEqual({ after: 3 });
  });

  it("retries after a failure", () => {
    expect(nextFetch(run(...loaded, { type: "resync" }, requested, { type: "failed" }))).toEqual({ after: 3 });
  });

  it("doesn't chase a seq the server has never heard of", () => {
    expect(nextFetch(run(...loaded, { type: "hinted", seq: 99 }, requested, received(3)))).toBeNull();
  });

  it("ignores a response nobody is waiting for", () => {
    const state = run(...loaded);
    expect(reduceChannel(state, received(9, 9))).toBe(state);
  });
});
