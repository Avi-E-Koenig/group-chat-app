import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../db/testing.ts";
import { authFor, cookieOf, newcomer, tokenIn } from "./testing.ts";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(() =>
  db.owner.query(
    `TRUNCATE auth."user", auth.rate_limit, auth.verification, auth.email_log, profiles, realtime_jobs CASCADE`,
  ),
);

const build = (options?: Parameters<typeof authFor>[1]) => authFor(db, options);

const ann = { name: "Ann", email: "ann@example.com", password: "correct horse" };
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;

describe("signing up", () => {
  it("creates a profile with the same id", async () => {
    const response = await newcomer(build(), ann);
    expect(response.status).toBe(200);
    const { user } = await response.json();
    const { rows } = await db.owner.query("SELECT id, display_name FROM profiles");
    expect(rows).toEqual([{ id: user.id, display_name: "Ann" }]);
  });

  it.each(["", "   ", "x".repeat(61)])("refuses the name %j", async (name) => {
    const { post, waiting } = build();
    expect((await post("/start-sign-up", { ...ann, name })).status).toBe(400);
    expect(waiting).toEqual([]);
  });

  it("keeps the session for days, out of reach of scripts", async () => {
    const [cookie] = (await newcomer(build(), ann)).headers.getSetCookie();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(Number(/Max-Age=(\d+)/i.exec(cookie!)?.[1])).toBeGreaterThan(86_400);
  });

  it("leaves no account behind when the profile can't be created, and the link still works", async () => {
    const { askForLink, post } = build();
    const token = tokenIn(await askForLink("/start-sign-up", ann));
    await db.owner.query("ALTER TABLE profiles ADD CONSTRAINT broken CHECK (display_name <> 'Ann')");
    const lines = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await post("/choose-password", { token, password: ann.password })).ok).toBe(false);
      expect(await count(`auth."user"`)).toBe(0);
      // The log says what went wrong, but not for whom.
      expect(lines.mock.calls).toEqual([["Better Auth:", "Failed at /api/auth/choose-password", "23514"]]);
    } finally {
      lines.mockRestore();
      await db.owner.query("ALTER TABLE profiles DROP CONSTRAINT broken");
    }
    expect((await post("/choose-password", { token, password: ann.password })).status).toBe(200);
  });

  it("can be switched off, while existing accounts still sign in", async () => {
    const open = build();
    await newcomer(open, ann);
    const early = tokenIn(await open.askForLink("/start-sign-up", { name: "Ben", email: "ben@example.com" }));
    const closed = build({ signUpOpen: false });
    const refused = await closed.post("/start-sign-up", { name: "Cat", email: "cat@example.com" });
    expect([refused.status, (await refused.json()).code]).toEqual([400, "SIGN_UP_CLOSED"]);
    // Nor through a link from before.
    expect((await closed.post("/choose-password", { token: early, password: "whatever it is" })).status).toBe(400);
    expect(await count(`auth."user"`)).toBe(1);
    expect((await closed.post("/sign-in/email", ann)).status).toBe(200);
  });

  it("is closed without a sender, whatever the switch says", async () => {
    const { post, waiting } = build({ signUpOpen: true, send: null });
    expect((await post("/start-sign-up", ann)).status).toBe(400);
    expect((await post("/forgot-password", ann)).status).toBe(400);
    expect(waiting).toEqual([]);
  });

  it("stops one address after five sign-ups in an hour, on every instance", async () => {
    const statuses: number[] = [];
    // A new instance each time, as on serverless, where memory isn't shared.
    for (let i = 0; i < 6; i++) {
      statuses.push((await build().post("/start-sign-up", { ...ann, email: `u${i}@example.com` })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await build().post("/start-sign-up", ann, { ip: "192.0.2.2" })).status).toBe(200);
  });
});

describe("signing in", () => {
  it("gives the same answer for a wrong password and an unknown email", async () => {
    const { post } = build();
    await newcomer(build(), ann);
    const wrong = await post("/sign-in/email", { ...ann, password: "not the password" });
    const unknown = await post("/sign-in/email", { ...ann, email: "nobody@example.com" });
    expect([wrong.status, await wrong.json()]).toEqual([unknown.status, await unknown.json()]);
    expect(wrong.status).toBe(401);
  });

  it("limits guesses per address", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await build().post("/sign-in/email", ann)).status;
    expect(last).toBe(429);
  });
});

describe("signing out", () => {
  it("ends the session and queues the end of its live connection", async () => {
    const site = build();
    const { auth, post } = site;
    const signedUp = await newcomer(site, ann);
    const { user } = await signedUp.json();
    const cookie = cookieOf(signedUp);
    const headers = new Headers({ cookie });
    expect((await auth.api.getSession({ headers }))?.user.id).toBe(user.id);

    expect((await post("/sign-out", {}, { cookie })).status).toBe(200);
    // The old cookie is worthless even if someone kept it.
    expect(await auth.api.getSession({ headers })).toBeNull();
    const { rows } = await db.owner.query("SELECT kind, profile_id FROM realtime_jobs");
    expect(rows).toEqual([{ kind: "revoke", profile_id: user.id }]);
  });

  it("reports a failure instead of pretending, and works on the next try", async () => {
    const site = build();
    const { post } = site;
    const cookie = cookieOf(await newcomer(site, ann));
    await db.owner.query("ALTER TABLE realtime_jobs ADD CONSTRAINT broken CHECK (kind <> 'revoke')");
    try {
      const response = await post("/sign-out", {}, { cookie });
      expect(response.status).toBe(500);
      expect(response.headers.getSetCookie()).toEqual([]);
    } finally {
      await db.owner.query("ALTER TABLE realtime_jobs DROP CONSTRAINT broken");
    }
    expect((await post("/sign-out", {}, { cookie })).status).toBe(200);
    expect(await count("auth.session")).toBe(0);
  });

  it("only ends the session on this device", async () => {
    const site = build();
    const { auth, post } = site;
    const phone = cookieOf(await newcomer(site, ann));
    const laptop = cookieOf(await post("/sign-in/email", ann));
    await post("/sign-out", {}, { cookie: phone });
    expect(await auth.api.getSession({ headers: new Headers({ cookie: laptop }) })).not.toBeNull();
  });

  it("can't be triggered from another site", async () => {
    const site = build();
    const cookie = cookieOf(await newcomer(site, ann));
    expect((await site.post("/sign-out", {}, { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect(await count("auth.session")).toBe(1);
  });
});

it("ends a session on its date, however recently it was used", async () => {
  const site = build();
  const { auth } = site;
  const headers = new Headers({ cookie: cookieOf(await newcomer(site, ann)) });
  const expiry = async () => (await db.owner.query("SELECT expires_at FROM auth.session")).rows[0].expires_at;
  await db.owner.query("UPDATE auth.session SET expires_at = now() + interval '1 day'");
  const before = await expiry();
  expect(await auth.api.getSession({ headers })).not.toBeNull();
  expect(await expiry()).toEqual(before);
  await db.owner.query("UPDATE auth.session SET expires_at = now() - interval '1 second'");
  expect(await auth.api.getSession({ headers })).toBeNull();
});

it("doesn't let someone change the name behind the profile's back", async () => {
  const site = build();
  const cookie = cookieOf(await newcomer(site, ann));
  expect((await site.post("/update-user", { name: "Someone else" }, { cookie })).status).toBe(404);
});

describe("the two roles", () => {
  it.each(["profiles", "clubs", "conversations", "messages", "realtime_jobs"])("auth can't read %s", async (table) => {
    await expect(db.auth.execute(`SELECT FROM ${table}`)).rejects.toMatchObject({ cause: { code: "42501" } });
  });

  it.each([`"user"`, "session", "account", "verification", "rate_limit", "email_log"])(
    "the app can't read auth.%s",
    async (table) => {
      await expect(db.raw.query(`SELECT FROM auth.${table}`)).rejects.toMatchObject({ code: "42501" });
    },
  );
});
