import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ChannelEvent,
  type ChannelState,
  type Sequenced,
  hasOlder,
  nextFetch,
  nextRefresh,
  openChannel,
  reduceChannel,
} from "./channel";
import { summarizeThreads } from "../../domain/threads";

const PAGE = 3;

type Item = Sequenced & { authorId: string; createdAt: string; deleted: boolean; parentId?: string };

/** Pages count the channel's own messages. The replies in between come on top. */
const pageOf = (log: Item[]) => log.slice((log.filter(isOwn).at(-PAGE)?.seq ?? 1) - 1);
const isOwn = ({ parentId }: Item) => !parentId;

/** A server, a lossy network and one client, driven step by step. */
class World {
  log: Item[] = [];
  /** Hints published but not delivered. */
  wire: number[] = [];
  /** The same for edits and deletions. */
  changes: number[] = [];
  /** The latest news of each message, if the client has heard nothing since. */
  unheard = new Map<number, "hinted" | "changed">();
  /** Own messages committed but not confirmed to the client yet, as they were then. */
  unconfirmed: Item[] = [];
  state: ChannelState<Item> = openChannel();
  /** Where the first page began, noted from the server's side. */
  private start: number | null = null;
  /** The running request for older messages. */
  private digging: { before: number; log: Item[] | null } | null = null;
  /** The running request for messages that changed. */
  private refreshing: { from: number; to: number; log: Item[] | null } | null = null;
  /** The running fetch. `log` is what the server read for it, once it has. */
  private reading: { after: number | null; log: Item[] | null } | null = null;

  /** The newest copy of each message the client has had. */
  private shown = new Map<number, number>();

  apply(event: ChannelEvent<Item>) {
    const before = this.state.cursor ?? 0;
    this.state = reduceChannel(this.state, event);
    this.check(before);
  }

  /** True after every single event, not just at the end. */
  private check(before: number) {
    const { messages, cursor } = this.state;
    const seqs = messages.map(({ seq }) => seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
    if (cursor === null || this.start === null) return;
    expect(cursor).toBeGreaterThanOrEqual(before);
    const complete = messages.filter(({ seq }) => seq <= cursor);
    expect(complete.map(({ id }) => id)).toEqual(this.log.slice(this.start - 1, cursor).map(({ id }) => id));
    // Nothing ever goes back to an older copy.
    for (const { seq, rev } of messages) {
      expect(rev).toBeGreaterThanOrEqual(this.shown.get(seq) ?? 0);
      this.shown.set(seq, rev);
    }
  }

  /** `answers` picks what it is a reply to, if anything. */
  commit(answers: number | null) {
    const seq = this.log.length + 1;
    const own = this.log.filter(isOwn);
    const parent = answers === null ? undefined : own[answers % own.length];
    const item = { id: `m_${seq}`, seq, rev: 0, authorId: `p_${seq % 3}`, createdAt: `${seq}`, deleted: false };
    this.log.push(parent ? { ...item, parentId: parent.id } : item);
    this.wire.push(seq);
    this.unheard.set(seq, "hinted");
    return this.log.at(-1)!;
  }

  /** Someone edits or deletes a message. */
  change(pick: number) {
    const row = this.log[pick % this.log.length];
    if (!row) return;
    this.log[row.seq - 1] = { ...row, rev: row.rev + 1, deleted: row.deleted || pick % 2 === 0 };
    this.changes.push(row.seq);
    this.unheard.set(row.seq, "changed");
  }

  /** Delivers, repeats or loses one waiting hint, in any order. */
  hint(type: "hinted" | "changed", pick: number, fate: "deliver" | "repeat" | "drop") {
    const wire = type === "hinted" ? this.wire : this.changes;
    const index = pick % wire.length;
    const seq = wire[index];
    if (seq === undefined) return;
    if (fate !== "repeat") wire.splice(index, 1);
    if (fate === "drop") return;
    if (type === "changed" || this.unheard.get(seq) === "hinted") this.unheard.delete(seq);
    this.apply({ type, seq });
  }

  confirm(pick: number, arrives: boolean) {
    const [row] = this.unconfirmed.splice(pick % this.unconfirmed.length, 1);
    if (row && arrives) this.apply({ type: "sent", row });
  }

  startFetch() {
    const fetch = nextFetch(this.state);
    if (!fetch) return;
    this.reading = { ...fetch, log: null };
    this.apply({ type: "requested" });
  }

  /** The server takes its snapshot, at any moment between a request and its response. */
  read() {
    for (const request of [this.reading, this.digging, this.refreshing]) if (request) request.log ??= [...this.log];
  }

  finishFetch(ok: boolean) {
    if (!this.reading) return;
    this.read();
    const { after, log } = this.reading as { after: number | null; log: Item[] };
    this.reading = null;
    if (!ok) return this.apply({ type: "failed" });
    const rows = after === null ? pageOf(log) : log.filter(({ seq }) => seq > after).slice(0, PAGE);
    this.start ??= pageOf(log)[0]?.seq ?? 1;
    this.apply({ type: "received", rows, latestSeq: log.length });
  }

  startOlder() {
    if (!this.digging && hasOlder(this.state)) this.digging = { before: this.state.start!, log: null };
  }

  finishOlder(ok: boolean) {
    this.read();
    const { digging } = this;
    this.digging = null;
    if (!digging || !ok) return;
    const rows = pageOf(digging.log!.filter(({ seq }) => seq < digging.before));
    this.start = rows[0]!.seq;
    this.apply({ type: "older", before: digging.before, rows });
  }

  startRefresh() {
    const wanted = nextRefresh(this.state, this.digging !== null);
    if (!wanted) return;
    this.refreshing = { ...wanted, log: null };
    this.apply({ type: "refreshing" });
  }

  finishRefresh(ok: boolean) {
    this.read();
    const { refreshing } = this;
    this.refreshing = null;
    if (!refreshing) return;
    if (!ok) return this.apply({ type: "refreshFailed" });
    const { from, to, log } = refreshing;
    this.apply({ type: "refreshed", rows: log!.filter(({ seq }) => seq >= from && seq <= to), ends: true });
  }

  settle() {
    this.finishFetch(true);
    this.finishOlder(true);
    this.finishRefresh(true);
    for (let i = 0; nextFetch(this.state) || nextRefresh(this.state, false); i++) {
      if (i > this.log.length + 4) throw new Error("keeps fetching without settling");
      this.startFetch();
      this.finishFetch(true);
      this.startRefresh();
      this.finishRefresh(true);
    }
  }

  readToTheBeginning() {
    while (hasOlder(this.state)) {
      this.startOlder();
      this.finishOlder(true);
    }
    expect(this.state.messages).toEqual(this.log);
  }

  expectInStep() {
    expect(this.state.messages).toEqual(this.log.slice(this.start! - 1));
    expect(this.state.cursor).toBe(this.log.length);
    // What a message says about its replies is what the server would say.
    const [shown, stored] = [summarizeThreads(this.state.messages), summarizeThreads(this.log)];
    for (const { id } of this.state.messages.filter(isOwn)) expect(shown.get(id)).toEqual(stored.get(id));
  }
}

const step = fc.oneof(
  fc.record({ do: fc.constant("theirs" as const), answers: fc.option(fc.nat(20)) }),
  fc.record({ do: fc.constant("mine" as const) }),
  fc.record({ do: fc.constant("confirm" as const), pick: fc.nat(20), arrives: fc.boolean() }),
  fc.record({
    do: fc.constant("hint" as const),
    pick: fc.nat(20),
    fate: fc.constantFrom("deliver" as const, "repeat" as const, "drop" as const),
  }),
  fc.record({ do: fc.constant("change" as const), pick: fc.nat(20) }),
  fc.record({
    do: fc.constant("hint of change" as const),
    pick: fc.nat(20),
    fate: fc.constantFrom("deliver" as const, "repeat" as const, "drop" as const),
  }),
  fc.record({ do: fc.constant("start refresh" as const) }),
  fc.record({ do: fc.constant("finish refresh" as const), ok: fc.boolean() }),
  fc.record({ do: fc.constant("start" as const) }),
  fc.record({ do: fc.constant("read" as const) }),
  fc.record({ do: fc.constant("finish" as const), ok: fc.boolean() }),
  fc.record({ do: fc.constant("resync" as const) }),
  fc.record({ do: fc.constant("start older" as const) }),
  fc.record({ do: fc.constant("finish older" as const), ok: fc.boolean() }),
);
type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;

function play(steps: readonly Step[]) {
  const world = new World();
  for (const s of steps) {
    if (s.do === "theirs") world.commit(s.answers);
    if (s.do === "mine") world.unconfirmed.push(world.commit(null));
    if (s.do === "confirm") world.confirm(s.pick, s.arrives);
    if (s.do === "hint") world.hint("hinted", s.pick, s.fate);
    if (s.do === "change") world.change(s.pick);
    if (s.do === "hint of change") world.hint("changed", s.pick, s.fate);
    if (s.do === "start refresh") world.startRefresh();
    if (s.do === "finish refresh") world.finishRefresh(s.ok);
    if (s.do === "start") world.startFetch();
    if (s.do === "read") world.read();
    if (s.do === "finish") world.finishFetch(s.ok);
    if (s.do === "start older") world.startOlder();
    if (s.do === "finish older") world.finishOlder(s.ok);
    if (s.do === "resync") world.apply({ type: "resync" });
  }
  return world;
}

// `size`: without it, runs are about five steps long, whatever the maximum.
const steps = fc.array(step, { maxLength: 80, size: "max" });

/** Undelivered hints and confirmations are simply lost in both properties. */
// Thousands of runs each, which a slow CI machine needs more than the usual five seconds for.
describe("channel reconcile, whatever the network does", { timeout: 60_000 }, () => {
  it("matches the server after a focus or reconnect", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        world.apply({ type: "resync" });
        world.settle();
        world.expectInStep();
        world.readToTheBeginning();
      }),
      { numRuns: 10_000 },
    );
  });

  it("matches the server without one, as long as the last news of each message arrives", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        for (const [seq, type] of world.unheard) {
          if (type === "changed" || seq === world.log.length) world.apply({ type, seq });
        }
        world.settle();
        world.expectInStep();
      }),
      { numRuns: 10_000 },
    );
  });
});
