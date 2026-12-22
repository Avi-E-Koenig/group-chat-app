import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ChannelEvent,
  type ChannelState,
  type Sequenced,
  hasOlder,
  nextFetch,
  openChannel,
  reduceChannel,
} from "./channel";

const PAGE = 3;

/** A server, a lossy network and one client, driven step by step. */
class World {
  log: Sequenced[] = [];
  /** Hints published but not delivered. */
  wire: number[] = [];
  /** Own messages committed but not confirmed to the client yet. */
  unconfirmed: number[] = [];
  state: ChannelState<Sequenced> = openChannel();
  /** Where the first page began, noted from the server's side. */
  private start: number | null = null;
  /** The running request for older messages. */
  private digging: { before: number } | null = null;
  /** The running fetch. `logged` is the log's length at the moment the server read it, once it has. */
  private reading: { after: number | null; logged: number | null } | null = null;

  apply(event: ChannelEvent<Sequenced>) {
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
    expect(messages.filter(({ seq }) => seq <= cursor)).toEqual(this.log.slice(this.start - 1, cursor));
  }

  commit() {
    const seq = this.log.length + 1;
    this.log.push({ id: `m_${seq}`, seq });
    this.wire.push(seq);
    return seq;
  }

  /** Delivers, repeats or loses one waiting hint, in any order. */
  hint(pick: number, fate: "deliver" | "repeat" | "drop") {
    const index = pick % this.wire.length;
    const seq = this.wire[index];
    if (seq === undefined) return;
    if (fate !== "repeat") this.wire.splice(index, 1);
    if (fate !== "drop") this.apply({ type: "hinted", seq });
  }

  confirm(pick: number, arrives: boolean) {
    const [seq] = this.unconfirmed.splice(pick % this.unconfirmed.length, 1);
    if (seq !== undefined && arrives) this.apply({ type: "sent", row: this.log[seq - 1]! });
  }

  startFetch() {
    const fetch = nextFetch(this.state);
    if (!fetch) return;
    this.reading = { ...fetch, logged: null };
    this.apply({ type: "requested" });
  }

  /** The server takes its snapshot, at any moment between the request and the response. */
  read() {
    if (this.reading) this.reading.logged ??= this.log.length;
  }

  finishFetch(ok: boolean) {
    if (!this.reading) return;
    this.read();
    const { after, logged } = this.reading;
    this.reading = null;
    if (!ok) return this.apply({ type: "failed" });
    const log = this.log.slice(0, logged!);
    const rows = after === null ? log.slice(-PAGE) : log.filter(({ seq }) => seq > after).slice(0, PAGE);
    this.start ??= Math.max(1, log.length - PAGE + 1);
    this.apply({ type: "received", rows, latestSeq: log.length });
  }

  startOlder() {
    if (!this.digging && hasOlder(this.state)) this.digging = { before: this.state.start! };
  }

  finishOlder(ok: boolean) {
    const { digging } = this;
    this.digging = null;
    if (!digging || !ok) return;
    const rows = this.log.filter(({ seq }) => seq < digging.before).slice(-PAGE);
    this.start = rows[0]!.seq;
    this.apply({ type: "older", ...digging, rows });
  }

  settle() {
    this.finishFetch(true);
    for (let i = 0; nextFetch(this.state); i++) {
      if (i > this.log.length + 2) throw new Error("keeps fetching without settling");
      this.startFetch();
      this.finishFetch(true);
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
  }
}

const step = fc.oneof(
  fc.record({ do: fc.constant("theirs" as const) }),
  fc.record({ do: fc.constant("mine" as const) }),
  fc.record({ do: fc.constant("confirm" as const), pick: fc.nat(20), arrives: fc.boolean() }),
  fc.record({
    do: fc.constant("hint" as const),
    pick: fc.nat(20),
    fate: fc.constantFrom("deliver" as const, "repeat" as const, "drop" as const),
  }),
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
    if (s.do === "theirs") world.commit();
    if (s.do === "mine") world.unconfirmed.push(world.commit());
    if (s.do === "confirm") world.confirm(s.pick, s.arrives);
    if (s.do === "hint") world.hint(s.pick, s.fate);
    if (s.do === "start") world.startFetch();
    if (s.do === "read") world.read();
    if (s.do === "finish") world.finishFetch(s.ok);
    if (s.do === "start older") world.startOlder();
    if (s.do === "finish older") world.finishOlder(s.ok);
    if (s.do === "resync") world.apply({ type: "resync" });
  }
  return world;
}

const steps = fc.array(step, { maxLength: 60 });

/** Undelivered hints and confirmations are simply lost in both properties. */
describe("channel reconcile, whatever the network does", () => {
  it("matches the server after a focus or reconnect", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        world.apply({ type: "resync" });
        world.settle();
        world.expectInStep();
        world.readToTheBeginning();
      }),
      { numRuns: 2000 },
    );
  });

  it("matches the server without one, as long as the newest message's hint arrives", async () => {
    await fc.assert(
      fc.property(steps, (list) => {
        const world = play(list);
        if (world.log.length > 0) world.apply({ type: "hinted", seq: world.log.length });
        world.settle();
        world.expectInStep();
      }),
      { numRuns: 2000 },
    );
  });
});
