import { readdirSync, readFileSync } from "node:fs";
import { createEmailVerificationToken } from "better-auth/api";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_ACCOUNTS } from "../db/demo.ts";
import { createTestDb, fillMonth, type TestDb } from "../db/testing.ts";
import { limitsAt } from "../domain/live-limit.ts";
import { takeAllowance } from "./allowance.ts";
import { cleanUp } from "./clean-up.ts";
import { authFor, cookieOf, linkIn, newcomer, tokenIn } from "./testing.ts";

vi.mock("server-only", () => ({}));

let db: TestDb;
let site: ReturnType<typeof authFor>;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(async () => {
  await db.owner.query(
    `TRUNCATE auth."user", auth.rate_limit, auth.verification, auth.email_log, profiles, realtime_jobs CASCADE`,
  );
  site = authFor(db);
});

const ann = { name: "Ann", email: "ann@example.com", password: "correct horse" };
const INVITE = `/join/${"a1".repeat(16)}`;
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;
const choose = (token: unknown, password = ann.password) => site.post("/choose-password", { token, password });
const signIn = async (password = ann.password) =>
  (await site.post("/sign-in/email", { email: ann.email, password })).status;
const signUp = async (person: object = ann) => tokenIn(await site.askForLink("/start-sign-up", person));
const forgot = async () => tokenIn(await site.askForLink("/forgot-password", { email: ann.email }));

describe("signing up", () => {
  it("makes the account only when the password is chosen", async () => {
    const token = await signUp();
    expect(site.emails).toMatchObject([{ to: ann.email, subject: "Finish signing up to Usuals" }]);
    expect(await count(`auth."user"`)).toBe(0);
    expect(await count("profiles")).toBe(0);
    expect(await signIn()).toBe(401);

    expect((await choose(token)).status).toBe(200);
    expect(await signIn()).toBe(200);
  });

  it("waits for next month once this one is full, also with a link from before", async () => {
    await fillMonth(db.owner, limitsAt(new Date()).signUps - 1);
    const early = await signUp();
    expect(early).toBeTruthy();
    await fillMonth(db.owner, limitsAt(new Date()).signUps);
    const late = await site.post("/start-sign-up", { name: "Ben", email: "ben@example.com" });
    expect([late.status, (await late.json()).code]).toEqual([400, "SIGN_UP_CLOSED"]);
    const chosen = await choose(early);
    expect([chosen.status, (await chosen.json()).code]).toEqual([400, "SIGN_UP_CLOSED"]);
    expect(await count(`auth."user"`)).toBe(0);
    // Another month has room.
    await db.owner.query("UPDATE live_users SET month = month - interval '1 month'");
    expect((await choose(await signUp())).status).toBe(200);
    // Whoever has an account can still get back in when it is full.
    await fillMonth(db.owner, limitsAt(new Date()).signUps);
    expect((await choose(await forgot(), "another horse")).status).toBe(200);
    expect(await signIn("another horse")).toBe(200);
    await db.owner.query("TRUNCATE live_users");
  });

  it("takes no password", async () => {
    // Someone else registers Ann's address, with a password only they know. Then she opens the link.
    const token = await signUp({ ...ann, password: "the stranger's" });
    expect((await choose(token)).status).toBe(200);
    expect(await signIn("the stranger's")).toBe(401);
    expect(await signIn()).toBe(200);
  });

  it("doesn't let a stranger's sign-up block the address, or name its owner", async () => {
    await signUp({ ...ann, name: "Rude words" });
    expect((await choose(await signUp())).status).toBe(200);
    const { rows } = await db.owner.query("SELECT display_name FROM profiles");
    expect(rows).toEqual([{ display_name: "Ann" }]);
  });

  it("tells the owner of an existing account, and changes nothing about it", async () => {
    await newcomer(site, ann);
    expect(await signUp({ name: "Rude words", email: "ANN@example.com" })).toBeNull();
    expect(site.emails).toMatchObject([{ to: ann.email, subject: "You already have a Usuals account" }]);
    expect(await count("auth.verification")).toBe(0);
    expect(await signIn()).toBe(200);
  });

  it("never repeats what was typed in an email", async () => {
    await signUp({ ...ann, name: "Rude words", next: "https://evil.example" });
    const [first] = site.emails;
    await newcomer(site, ann);
    await signUp({ ...ann, name: "Rude words", next: "https://evil.example" });
    const all = JSON.stringify([first, ...site.emails]);
    expect(all).not.toMatch(/Rude|evil/);
  });

  it("carries an invite through the link, and nothing else", async () => {
    expect((await site.askForLink("/start-sign-up", { ...ann, next: INVITE }))?.searchParams.get("next")).toBe(INVITE);
    const other = await site.askForLink("/start-sign-up", { ...ann, next: "//evil.example" });
    expect(other?.searchParams.has("next")).toBe(false);
  });
});

describe("the link", () => {
  it("works once", async () => {
    const token = await signUp();
    expect((await choose(token)).status).toBe(200);
    const again = await choose(token, "another password");
    expect([again.status, (await again.json()).code]).toEqual([400, "INVALID_LINK"]);
    expect(await signIn()).toBe(200);
  });

  it("works for one hour", async () => {
    const token = await signUp();
    const { rows } = await db.owner.query(
      "SELECT extract(epoch FROM expires_at - now())::int AS left FROM auth.verification",
    );
    expect(rows[0].left).toBeGreaterThan(3500);
    expect(rows[0].left).toBeLessThanOrEqual(3600);
    await db.owner.query("UPDATE auth.verification SET expires_at = now() - interval '1 second'");
    expect((await choose(token)).status).toBe(400);
    expect(await count(`auth."user"`)).toBe(0);
  });

  it("changes nothing when it is only opened, and Better Auth's own routes stay off", async () => {
    await newcomer(site, ann);
    const token = await forgot();
    for (const path of ["/choose-password", "/reset-password", "/verify-email", `/reset-password/${token}`]) {
      const url = `http://localhost:3000/api/auth${path}?token=${token}&callbackURL=/app`;
      expect((await site.auth.handler(new Request(url))).status, path).not.toBe(200);
    }
    const body = { ...ann, token, newPassword: "not by this way", currentPassword: ann.password };
    const cookie = cookieOf(await site.post("/sign-in/email", ann));
    for (const path of [
      "/sign-up/email",
      "/reset-password",
      "/request-password-reset",
      "/send-verification-email",
      "/change-password",
    ]) {
      expect((await site.post(path, body, { cookie })).status, path).toBe(404);
    }
    expect(await signIn()).toBe(200);
    expect((await choose(token, "a new password")).status).toBe(200);
  });

  it("isn't Better Auth's, which confirms an address as soon as it is opened", async () => {
    await newcomer(site, ann);
    await db.owner.query(`UPDATE auth."user" SET email_verified = false`);
    const { secret } = await site.auth.$context;
    const token = await createEmailVerificationToken(secret, ann.email);
    const opened = await site.auth.handler(new Request(`http://localhost:3000/api/auth/verify-email?token=${token}`));
    expect(opened.status).toBe(404);
    expect(await signIn()).toBe(403);
  });

  it("isn't readable in the database", async () => {
    const token = await signUp();
    const { rows } = await db.owner.query("SELECT identifier, value FROM auth.verification");
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("survives a password that is too short", async () => {
    const token = await signUp();
    expect((await choose(token, "short")).status).toBe(400);
    expect((await choose(token, "x".repeat(129))).status).toBe(400);
    expect((await choose(token)).status).toBe(200);
  });

  it("ends the person's other links, and nobody else's", async () => {
    // An underscore stands for any character in a LIKE pattern.
    const similar = { ...ann, name: "Eve", email: "a_n@example.com" };
    const [first, second] = [await signUp(similar), await signUp(similar)];
    const anns = await signUp();
    expect((await choose(first)).status).toBe(200);
    expect((await choose(second)).status).toBe(400);
    expect((await choose(anns)).status).toBe(200);
  });

  it("works once, even when it is used twice at the same moment", async () => {
    await newcomer(site, ann);
    const token = await forgot();
    const answers = await Promise.all(["password 0", "password 1"].map((password) => choose(token, password)));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
  });

  it("answers properly when several of one person's are used at the same moment", async () => {
    await newcomer(site, ann);
    for (let round = 0; round < 5; round++) {
      await db.owner.query("TRUNCATE auth.email_log, auth.rate_limit");
      const links = [await forgot(), await forgot(), await forgot()];
      const answers = await Promise.all(links.map((token) => choose(token)));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 400, 400]);
    }
  });

  it("for signing up never changes an account that was made since", async () => {
    // Asked for before there was an account, and only written down after.
    await site.post("/start-sign-up", ann);
    const [late] = site.waiting.splice(0);
    const { internalAdapter } = await site.auth.$context;
    const find = vi.spyOn(internalAdapter, "findUserByEmail").mockResolvedValueOnce(null);
    await newcomer(authFor(db), ann);
    await late!();
    find.mockRestore();
    const answer = await choose(tokenIn(linkIn(site.emails.at(-1)!)), "a stranger's");
    expect((await answer.json()).code).toBe("INVALID_LINK");
    expect(await signIn()).toBe(200);
  });

  it("lets only one of two at once through", async () => {
    const links = [await signUp(), await signUp()];
    const statuses = await Promise.all(links.map(async (token, i) => (await choose(token, `password ${i}`)).status));
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    const works = [await signIn("password 0"), await signIn("password 1")];
    expect(works).toEqual(statuses.map((status) => (status === 200 ? 200 : 401)));
    expect(await count("auth.verification")).toBe(0);
  });
});

describe("a new password", () => {
  it("replaces the old one, ends every session and queues their live connections", async () => {
    const laptop = cookieOf(await newcomer(site, ann));
    const phone = cookieOf(await site.post("/sign-in/email", ann));
    const token = await forgot();
    expect(site.emails).toMatchObject([{ to: ann.email, subject: "Choose a new Usuals password" }]);
    expect(await count("auth.session")).toBe(2);

    expect((await choose(token, "a new password")).status).toBe(200);
    for (const cookie of [laptop, phone]) {
      expect(await site.auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
    }
    expect(await count("realtime_jobs")).toBe(2);
    expect(await signIn()).toBe(401);
    expect(await signIn("a new password")).toBe(200);
  });

  it("leaves nothing to a sign-in with the old one that was already on its way", async () => {
    await newcomer(site, ann);
    const token = await forgot();
    await db.owner.query("DELETE FROM auth.session");
    const waiting = async (howMany: number) =>
      vi.waitFor(async () => {
        const { rows } = await db.owner.query(
          "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        expect(rows).toHaveLength(howMany);
      }, 5000);
    const blocker = await db.owner.connect();
    let late, chosen;
    try {
      // The sign-in has checked the old password and wants to store its session. Then the new password comes in.
      await blocker.query("BEGIN; LOCK TABLE auth.session IN SHARE MODE");
      late = signIn();
      await waiting(1);
      chosen = choose(token, "a new password");
      await waiting(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    expect((await chosen).status).toBe(200);
    expect(await late).toBe(401);
    expect(await count("auth.session")).toBe(0);
    expect(await signIn("a new password")).toBe(200);
  });

  it("is all or nothing", async () => {
    await newcomer(site, ann);
    const token = await forgot();
    await db.owner.query("ALTER TABLE realtime_jobs ADD CONSTRAINT broken CHECK (kind <> 'revoke')");
    try {
      expect((await choose(token, "a new password")).ok).toBe(false);
      expect(await count("auth.session")).toBe(1);
      expect(await signIn()).toBe(200);
    } finally {
      await db.owner.query("ALTER TABLE realtime_jobs DROP CONSTRAINT broken");
    }
    expect((await choose(token, "a new password")).status).toBe(200);
  });

  it("confirms an account from before, which can't sign in until then", async () => {
    await newcomer(site, ann);
    await db.owner.query(`UPDATE auth."user" SET email_verified = false`);
    expect(await signIn()).toBe(403);
    // The state of the account shows only to someone who knows its password.
    expect(await signIn("a wrong password")).toBe(401);
    expect((await choose(await forgot(), "a new password")).status).toBe(200);
    expect(await signIn("a new password")).toBe(200);
  });

  it("sends nothing to an address without an account", async () => {
    expect(await forgot()).toBeUndefined();
    expect(await count("auth.email_log")).toBe(0);
  });
});

describe("what the answer gives away", () => {
  const answer = async (path: string, email: string) => {
    const response = await site.post(path, { name: "Ann", email });
    const headers = [...response.headers].filter(([name]) => name !== "date");
    return { status: response.status, headers, body: await response.text() };
  };

  it.each(["/start-sign-up", "/forgot-password"])("%s answers the same for everyone", async (path) => {
    await newcomer(site, ann);
    expect(await answer(path, ann.email)).toEqual(await answer(path, "nobody@example.com"));
    // Past the limit for the address too.
    for (let i = 0; i < 3; i++) await takeAllowance(db.auth, ann.email, "new-password");
    expect((await answer(path, ann.email)).status).toBe(200);
  });

  it.each(["/start-sign-up", "/forgot-password"])("%s answers before it looks for the account", async (path) => {
    await newcomer(site, ann);
    const blocker = await db.owner.connect();
    try {
      // Any look at the accounts would now wait.
      await blocker.query(`BEGIN; LOCK TABLE auth."user", auth.verification, auth.email_log`);
      expect((await answer(path, ann.email)).status).toBe(200);
      expect(site.emails).toHaveLength(1);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    await site.finish();
    expect(site.emails).toHaveLength(2);
  });

  it("keeps the address out of the log when sending fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = authFor(db, {
      send: ({ to }) => Promise.reject(Object.assign(new Error(`550 no mailbox ${to}`), { code: "EENVELOPE" })),
    });
    expect((await failing.post("/start-sign-up", ann)).status).toBe(200);
    await failing.finish();
    expect(log.mock.calls).toEqual([["Email not sent:", "EENVELOPE"]]);
    log.mockRestore();
  });
});

describe("the limits", () => {
  const sentBefore = (kind: string, times: number, ago = "2 hours") =>
    db.owner.query(
      `INSERT INTO auth.email_log (address, kind, sent_at)
         SELECT n || '@example.com', $1, now() - $2::interval FROM generate_series(1, $3) n`,
      [kind, ago, times],
    );
  const take = (kind: "finish-sign-up" | "already-signed-up" | "new-password", address = ann.email) =>
    takeAllowance(db.auth, address, kind);

  it("sends one address three emails an hour, however it is written", async () => {
    for (const email of ["ann@example.com", "Ann@Example.com", "ANN@EXAMPLE.COM"]) {
      expect(await signUp({ ...ann, email })).toBeTruthy();
    }
    expect(await signUp()).toBeUndefined();
    expect(await signUp({ ...ann, email: "ben@example.com" })).toBeTruthy();
    await db.owner.query("UPDATE auth.email_log SET sent_at = sent_at - interval '1 hour'");
    expect(await take("new-password")).toBe(true);
  });

  it("keeps room for a new password when someone else signs up with the address", async () => {
    await newcomer(site, ann);
    for (let i = 0; i < 3; i++) await signUp();
    expect(await signUp()).toBeUndefined();
    expect(await forgot()).toBeTruthy();
  });

  it("holds when many ask at once", async () => {
    const taken = await Promise.all(Array.from({ length: 10 }, () => take("new-password")));
    expect(taken.filter(Boolean)).toHaveLength(3);
  });

  it("stops sign-ups of every kind at 150 a day, and everything at 200", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await sentBefore("finish-sign-up", 100);
    await sentBefore("already-signed-up", 49);
    expect(await take("already-signed-up")).toBe(true);
    expect(await take("finish-sign-up")).toBe(false);
    expect(await take("already-signed-up")).toBe(false);
    expect(await take("new-password")).toBe(true);
    await sentBefore("new-password", 48);
    expect(await take("new-password")).toBe(true);
    expect(await take("new-password", "ben@example.com")).toBe(false);
    log.mockRestore();
  });

  it("forgets the addresses after a day", async () => {
    await sentBefore("new-password", 200, "25 hours");
    expect(await take("new-password")).toBe(true);
    expect(await count("auth.email_log")).toBe(1);
  });

  it("counts before sending, so a failure doesn't give the turn back", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = authFor(db, { send: () => Promise.reject(new Error("down")) });
    await failing.askForLink("/start-sign-up", ann);
    expect(await count("auth.email_log")).toBe(1);
    log.mockRestore();
  });
});

it("confirms only our own accounts in the migration, and signs everyone else out", async () => {
  const emails = [...DEMO_ACCOUNTS.map(({ email }) => email), "someone@example.com"];
  await db.owner.query(`INSERT INTO auth."user" (id, name, email) SELECT e, 'x', e FROM unnest($1::text[]) e`, [
    emails,
  ]);
  await db.owner.query(
    `INSERT INTO auth.session (id, token, user_id, expires_at) SELECT id, id, id, now() + interval '1 day' FROM auth."user"`,
  );
  const folder = new URL("../../drizzle/", import.meta.url);
  const file = readdirSync(folder).find((name) => name.endsWith("_email.sql"))!;
  await db.owner.query(
    readFileSync(new URL(file, folder), "utf8").split("--> statement-breakpoint").slice(-2).join(";"),
  );
  const { rows } = await db.owner.query(`SELECT email FROM auth."user" WHERE email_verified`);
  expect(rows.map(({ email }) => email).sort()).toEqual(DEMO_ACCOUNTS.map(({ email }) => email).sort());
  expect(await count("auth.session")).toBe(DEMO_ACCOUNTS.length);
});

it("takes no form from another site", async () => {
  const token = await signUp();
  for (const path of ["/start-sign-up", "/forgot-password", "/choose-password"]) {
    const response = await site.post(path, { ...ann, token }, { origin: "https://evil.example" });
    expect(response.status, path).toBe(403);
  }
  expect(site.waiting).toEqual([]);
  expect(await count(`auth."user"`)).toBe(0);
});

it("puts this site's address in the link, whatever address the request came to", async () => {
  await site.auth.handler(
    new Request("https://evil.example/api/auth/start-sign-up", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-host": "evil.example" },
      body: JSON.stringify(ann),
    }),
  );
  await site.finish();
  expect(site.emails.map((email) => linkIn(email).origin)).toEqual(["http://localhost:3000"]);
});

it("deletes what no longer counts, and nothing else", async () => {
  await newcomer(site, ann);
  await forgot();
  const left = async () =>
    Promise.all(["email_log", "rate_limit", "verification", "session"].map((t) => count(`auth.${t}`)));
  const before = await left();
  expect(before.every((rows) => rows! > 0)).toBe(true);
  await cleanUp(db.auth);
  expect(await left()).toEqual(before);
  await db.owner.query(`
    UPDATE auth.email_log SET sent_at = now() - interval '25 hours';
    UPDATE auth.rate_limit SET last_request = last_request - 25 * 60 * 60 * 1000;
    UPDATE auth.verification SET expires_at = now() - interval '1 second';
    UPDATE auth.session SET expires_at = now() - interval '1 second'`);
  await cleanUp(db.auth);
  expect(await left()).toEqual([0, 0, 0, 0]);
});
