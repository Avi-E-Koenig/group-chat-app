import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { markRead } from "../../db/messages.ts";
import { createTestDb, seedTestClubs, type TestDb } from "../../db/testing.ts";
import { runAs } from "../../db/with-user.ts";
import { capabilityFor } from "../contracts/channels.ts";
import { runRevocations } from "./revocations.ts";
import { issueToken, type Mint } from "./token.ts";

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query(`TRUNCATE profiles, clubs, realtime_jobs, live_users, auth."user" CASCADE`);
  await seedTestClubs(db.owner);
  await db.owner.query(`
    TRUNCATE realtime_jobs;
    ALTER TABLE auth."user" DISABLE TRIGGER create_profile;
    INSERT INTO auth."user" (id, name, email) SELECT id, id, id FROM profiles;
    ALTER TABLE auth."user" ENABLE TRIGGER create_profile;
    INSERT INTO auth.session (id, token, user_id, expires_at)
      SELECT 's_' || id, id, id, now() + interval '30 days' FROM profiles;
  `);
});

const mint = vi.fn<Mint<string>>(async () => "token");
beforeEach(() => mint.mockClear());
const issue = (userId: string, id = `s_${userId}`) => issueToken(db.app, { id, userId }, mint);
const signOut = (userId: string) => db.owner.query("DELETE FROM auth.session WHERE user_id = $1", [userId]);
const jobs = async () =>
  (await db.owner.query("SELECT profile_id, attempts, last_error, done_at FROM realtime_jobs")).rows;

describe("issueToken", () => {
  it("counts each person once a month, and lets no new ones in when it is full", async () => {
    const people = async () => Number((await db.owner.query("SELECT auth.live_users() AS n")).rows[0].n);
    const most = (await people()) + 2;
    const ask = (userId: string) => issueToken(db.app, { id: `s_${userId}`, userId }, mint, most);
    // All at once, and there is room for two.
    const answers = await Promise.all(["ann", "ben", "cat", "dan"].map(ask));
    expect(answers.toSorted()).toEqual(["full", "full", "token", "token"]);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(await people()).toBe(most);
    const again = await Promise.all(["ann", "ben", "cat", "dan"].map(ask));
    expect(again).toEqual(answers);

    // Two tabs of one person at once take one place.
    await db.owner.query("TRUNCATE live_users");
    const last = (await people()) + 1;
    const tabs = await Promise.all([1, 2, 3].map(() => issueToken(db.app, { id: "s_ann", userId: "ann" }, mint, last)));
    expect(tabs).toEqual(["token", "token", "token"]);

    // A new month starts over, and forgets who was here.
    await db.owner.query("UPDATE live_users SET month = month - interval '1 month'");
    expect(await ask("dan")).toBe("token");
    expect((await db.owner.query("SELECT user_id FROM live_users")).rows).toEqual([{ user_id: "dan" }]);
    await db.owner.query("TRUNCATE live_users");
  });

  it("gives no token that is still good in the next month", async () => {
    const { rows } = await db.owner.query(
      "SELECT extract(epoch FROM date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month' - now() AT TIME ZONE 'UTC') * 1000 AS ms",
    );
    const left = Number(rows[0].ms);
    if (left > 60_000) {
      await issue("ann");
      expect(mint.mock.lastCall![0].ttl).toBeLessThan(left);
    }
    // Shortly before midnight.
    const near = async (ms: number) => {
      const app = {
        ...db.app,
        transaction: (run: (tx: unknown) => unknown) =>
          db.app.transaction((tx) => {
            const execute = tx.execute.bind(tx);
            tx.execute = (async (query: never) => {
              const answer = (await execute(query)) as unknown as { rows: { has_room?: boolean; ms_left: string }[] };
              for (const row of answer.rows) if ("has_room" in row) row.ms_left = String(ms);
              return answer;
            }) as never;
            return run(tx) as Promise<never>;
          }),
      } as unknown as TestDb["app"];
      return issueToken(app, { id: "s_ann", userId: "ann" }, mint);
    };
    expect(await near(5 * 60_000)).toBe("token");
    expect(mint.mock.lastCall![0].ttl).toBeLessThanOrEqual(5 * 60_000 - 10_000);
    await expect(near(8_000)).rejects.toThrow("The month is about to end");
  });

  it("gives nobody a token that took too long", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    mint.mockImplementationOnce(async () => {
      clock.mockReturnValue(now + 10_000);
      return "token";
    });
    await expect(issue("ann").finally(() => clock.mockRestore())).rejects.toThrow("Ably took too long");
  });

  it("counts nobody whose session is over, and shows nobody the list", async () => {
    await signOut("ann");
    expect(await issue("ann")).toBeNull();
    expect((await db.owner.query("SELECT FROM live_users")).rowCount).toBe(0);
    await expect(runAs(db.app, "ann", (tx) => tx.execute("select from live_users"))).rejects.toThrow();
    await expect(runAs(db.app, "ann", (tx) => tx.execute("select auth.live_users()"))).rejects.toThrow();
  });

  it("lists the user's own conversations and nothing else", async () => {
    expect(await issue("cat")).toBe("token");
    expect(mint.mock.calls[0]![0]).toMatchObject({
      clientId: "cat",
      capability: {
        "user:cat": ["subscribe"],
        "club:run": ["subscribe", "presence"],
        "ch:open": ["subscribe"],
        "ch:open:live": ["subscribe", "publish"],
      },
    });
    expect(Object.keys(mint.mock.calls[0]![0].capability)).toHaveLength(4);
  });

  it("leaves out conversations of a club the user is no longer in", async () => {
    await db.owner.query("INSERT INTO conversation_members (conversation_id, profile_id) VALUES ('secret', 'dan')");
    await issue("dan");
    expect(Object.keys(mint.mock.calls[0]![0].capability)).toEqual([
      "user:dan",
      "club:film",
      "ch:films",
      "ch:films:live",
    ]);
  });

  it("refuses a session that ended, expired or belongs to someone else", async () => {
    await signOut("ann");
    await db.owner.query("UPDATE auth.session SET expires_at = now() WHERE user_id = 'ben'");
    expect(await issue("ann")).toBeNull();
    expect(await issue("ben")).toBeNull();
    expect(await issue("cat", "s_dan")).toBeNull();
    expect(mint).not.toHaveBeenCalled();
  });

  it("doesn't hold up marking something as read", async () => {
    await db.owner.query("UPDATE conversations SET last_seq = 2 WHERE id = 'open'");
    let read: number | null = null;
    mint.mockImplementationOnce(async () => {
      read = await runAs(db.app, "ann", (tx) => markRead(tx, "open", 2));
      return "token";
    });
    expect(await issue("ann")).toBe("token");
    expect(read).toBe(2);
  });

  it("lasts an hour, or as long as the session if that is shorter", async () => {
    await issue("ann");
    await db.owner.query("UPDATE auth.session SET expires_at = now() + interval '5 minutes' WHERE user_id = 'ben'");
    await issue("ben");
    const [ann, ben] = mint.mock.calls.map(([{ ttl }]) => ttl);
    expect(ann).toBe(3_600_000);
    expect(ben).toBeLessThanOrEqual(290_000);
    expect(ben).toBeGreaterThan(280_000);
  });

  it.each([
    ["signing out", "DELETE FROM auth.session WHERE user_id = 'ann'"],
    ["leaving a channel", "DELETE FROM conversation_members WHERE profile_id = 'ann' AND conversation_id = 'open'"],
    ["leaving the club", "DELETE FROM club_members WHERE profile_id = 'ben'"],
  ])("makes %s wait until the token exists, so the revocation covers it", async (_name, removal) => {
    const userId = removal.includes("'ben'") ? "ben" : "ann";
    const order: string[] = [];
    let removing: Promise<unknown> | undefined;
    await issueToken(db.app, { id: `s_${userId}`, userId }, async () => {
      removing = db.owner.query(removal).then(() => order.push("removed"));
      await expect
        .poll(async () => {
          const blocked = "SELECT FROM pg_stat_activity WHERE query = $1 AND cardinality(pg_blocking_pids(pid)) > 0";
          return (await db.owner.query(blocked, [removal])).rowCount;
        })
        .toBe(1);
      order.push("minted");
    });
    await removing;
    expect(order).toEqual(["minted", "removed"]);
  });
});

it("refuses to build a capability that would match every channel", () => {
  expect(() => capabilityFor("ann", ["*"], [])).toThrow();
  expect(() => capabilityFor("ann", [], ["*"])).toThrow();
  expect(() => capabilityFor("ann:*", [], [])).toThrow();
});

describe("losing a club", () => {
  const waiting = async () => (await jobs()).map(({ profile_id }) => profile_id).toSorted();

  it.each([
    ["leaving it", "DELETE FROM club_members WHERE profile_id = 'cat'", ["cat"]],
    ["deleting it", "DELETE FROM clubs WHERE id = 'run'", ["ann", "ben", "cat"]],
  ])("cuts off people who had left every channel first: %s", async (_name, removal, expected) => {
    await db.owner.query("DELETE FROM conversation_members");
    await db.owner.query("TRUNCATE realtime_jobs");
    await db.owner.query(removal);
    expect(await waiting()).toEqual(expected);
  });

  it("asks once for someone who loses their channels with it", async () => {
    await db.owner.query("DELETE FROM club_members WHERE profile_id = 'ben'");
    expect(await waiting()).toEqual(["ben"]);
  });
});

const everyone = async (userIds: string[]) => userIds.map(() => null);

describe("runRevocations", () => {
  it("cuts off a whole club in one go", async () => {
    await db.owner.query("TRUNCATE realtime_jobs");
    await db.owner.query(
      "INSERT INTO realtime_jobs (kind, profile_id) SELECT 'revoke', 'p' || n FROM generate_series(1, 250) n",
    );
    const revoke = vi.fn(everyone);
    expect(await runRevocations(db.app, revoke)).toEqual({ done: 250, failed: 0 });
    expect(revoke.mock.calls.map(([ids]) => ids.length)).toEqual([100, 100, 50]);
  });

  it("revokes everyone waiting, once, even with several workers", async () => {
    for (const user of ["ann", "ben", "cat"]) await signOut(user);
    const revoked: string[] = [];
    const revoke = async (userIds: string[]) => {
      revoked.push(...userIds);
      // As slow as the real call, or the workers would never overlap.
      await new Promise((resolve) => setTimeout(resolve, 100));
      return userIds.map(() => null);
    };
    await Promise.all([1, 2, 3].map(() => runRevocations(db.app, revoke)));
    await runRevocations(db.app, revoke);
    expect(revoked.toSorted()).toEqual(["ann", "ben", "cat"]);
  });

  it("keeps a failed job, says why, and does it next time", async () => {
    await signOut("ann");
    expect(await runRevocations(db.app, () => Promise.reject(new Error("Ably is down")))).toEqual({
      done: 0,
      failed: 1,
    });
    expect(await jobs()).toEqual([
      { profile_id: "ann", attempts: 1, last_error: "Error: Ably is down", done_at: null },
    ]);
    expect(await runRevocations(db.app, everyone)).toEqual({ done: 1, failed: 0 });
    expect((await jobs())[0]).toMatchObject({ attempts: 2, last_error: null, done_at: expect.any(Date) });
  });

  it("doesn't let one job that keeps failing hold up the others", async () => {
    await signOut("ann");
    await signOut("ben");
    const revoke = async (userIds: string[]) => userIds.map((id) => (id === "ann" ? "no" : null));
    expect(await runRevocations(db.app, revoke)).toEqual({ done: 1, failed: 1 });
    expect((await jobs()).find(({ profile_id }) => profile_id === "ben")?.done_at).not.toBeNull();
  });
});
