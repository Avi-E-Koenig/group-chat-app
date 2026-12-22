import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type ChannelEvent, type ChannelState, type Sequenced, nextFetch, openChannel, reduceChannel } from "./channel";

const PAGE = 3;

/** A server, a lossy network and one client, driven step by step. */
class World {
  log: Sequenced[] = [];
  /** Hints published but not delivered. */
  wire: number[] = [];
  state: ChannelState<Sequenced> = openChannel();
  /** The running fetch: where it reads from, and how long the log was when it started. */
  private reading: { after: number | null; logged: number } | null = null;

  apply(event: ChannelEvent<Sequenced>) {
    const before = this.state.cursor;
    this.state = reduceChannel(this.state, event);
    this.check(before);
  }

  /** True after every single event, not just at the end. */
  private check(before: number | null) {
    const { messages, cursor } = this.state;
    const seqs = messages.map(({ seq }) => seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
    if (cursor === null) return;
    expect(cursor).toBeGreaterThanOrEqual(before ?? 0);
    // No gap between the first message shown and the cursor.
    const settled = seqs.filter((seq) => seq <= cursor);
    if (settled.length > 0) expect(settled).toHaveLength(cursor - settled[0]! + 1);
  }

  commit() {
    const seq = this.log.length + 1;
    this.log.push({ id: `m_${seq}`, seq });
    return seq;
  }

  /** Delivers, repeats or loses one waiting hint, in any order. */
  hint(pick: number, fate: "deliver" | "repeat" | "drop") {
    if (this.wire.length === 0) return;
    const index = pick % this.wire.length;
    const seq = this.wire[index]!;
    if (fate !== "repeat") this.wire.splice(index, 1);
    if (fate !== "drop") this.apply({ type: "hinted", seq });
  }

  startFetch() {
    const fetch = nextFetch(this.state);
    if (!fetch) return;
    this.reading = { ...fetch, logged: this.log.length };
    this.apply({ type: "requested" });
  }

  /** The server may have read its snapshot at any time during the fetch; `early` is right at the start. */
  finishFetch(ok: boolean, early = false) {
    if (!this.reading) return;
    const { after, logged } = this.reading;
    const log = early ? this.log.slice(0, logged) : this.log;
    this.reading = null;
    if (!ok) return this.apply({ type: "failed" });
    const rows = after === null ? log.slice(-PAGE) : log.filter(({ seq }) => seq > after).slice(0, PAGE);
    this.apply({ type: "received", rows, latestSeq: log.length });
  }

  settle() {
    this.finishFetch(true, true);
    for (let i = 0; nextFetch(this.state); i++) {
      if (i > this.log.length + 2) throw new Error("keeps fetching without settling");
      this.startFetch();
      this.finishFetch(true);
    }
  }

  expectInStep() {
    const first = this.state.messages[0]?.seq ?? 1;
    expect(this.state.messages).toEqual(this.log.slice(first - 1));
    expect(this.state.cursor).toBe(this.log.length);
  }
}

const step = fc.oneof(
  fc.record({ do: fc.constant("theirs" as const) }),
  fc.record({ do: fc.constant("mine" as const) }),
  fc.record({
    do: fc.constant("hint" as const),
    pick: fc.nat(20),
    fate: fc.constantFrom("deliver" as const, "repeat" as const, "drop" as const),
  }),
  fc.record({ do: fc.constant("start" as const) }),
  fc.record({ do: fc.constant("finish" as const), ok: fc.boolean(), early: fc.boolean() }),
  fc.record({ do: fc.constant("resync" as const) }),
);

type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;

function play(steps: readonly Step[]) {
  const world = new World();
  for (const s of steps) {
    if (s.do === "theirs") world.wire.push(world.commit());
    if (s.do === "mine") {
      const seq = world.commit();
      world.wire.push(seq);
      world.apply({ type: "sent", row: world.log[seq - 1]! });
    }
    if (s.do === "hint") world.hint(s.pick, s.fate);
    if (s.do === "start") world.startFetch();
    if (s.do === "finish") world.finishFetch(s.ok, s.early);
    if (s.do === "resync") world.apply({ type: "resync" });
  }
  return world;
}

const steps = fc.array(step, { maxLength: 60 });

describe("channel reconcile, whatever the network does", () => {
  it("matches the server after a focus or reconnect, even if every remaining hint is lost", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        world.wire = [];
        world.apply({ type: "resync" });
        world.settle();
        world.expectInStep();
      }),
      { numRuns: 2000 },
    );
  });

  it("matches the server without a resync, as long as the last hint arrives", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        world.apply({ type: "hinted", seq: world.commit() });
        world.settle();
        world.expectInStep();
      }),
      { numRuns: 2000 },
    );
  });
});
