import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../db/testing.ts";
import { createAuth } from "./create.ts";

const ORIGIN = "http://localhost:3000";
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(() => db.owner.query(`TRUNCATE auth."user", auth.rate_limit, profiles, realtime_jobs CASCADE`));

const build = (signUpOpen = true) =>
  createAuth(db.auth, { baseURL: ORIGIN, secret: "only-for-tests-only-for-tests-only", signUpOpen });

/** Through the real HTTP handler, where the limits and the origin check live. */
function post(path: string, body: object, { auth = build(), cookie = "", ip = "192.0.2.1", origin = ORIGIN } = {}) {
  return auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie, "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}

const ann = { name: "Ann", email: "ann@example.com", password: "correct horse" };
const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;

describe("signing up", () => {
  it("creates a profile with the same id", async () => {
    const response = await post("/sign-up/email", ann);
    expect(response.status).toBe(200);
    const { user } = await response.json();
    const { rows } = await db.owner.query("SELECT id, display_name FROM profiles");
    expect(rows).toEqual([{ id: user.id, display_name: "Ann" }]);
  });

  it.each(["", "   ", "x".repeat(61)])("refuses the name %j", async (name) => {
    expect((await post("/sign-up/email", { ...ann, name })).status).toBe(400);
    expect(await count(`auth."user"`)).toBe(0);
  });

  it("keeps the session for days, out of reach of scripts", async () => {
    const [cookie] = (await post("/sign-up/email", ann)).headers.getSetCookie();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(Number(/Max-Age=(\d+)/i.exec(cookie!)?.[1])).toBeGreaterThan(86_400);
  });

  it("leaves no account behind when the profile can't be created", async () => {
    await db.owner.query("ALTER TABLE profiles ADD CONSTRAINT broken CHECK (display_name <> 'Ann')");
    try {
      expect((await post("/sign-up/email", ann)).ok).toBe(false);
      expect(await count(`auth."user"`)).toBe(0);
    } finally {
      await db.owner.query("ALTER TABLE profiles DROP CONSTRAINT broken");
    }
  });

  it("can be switched off, while existing accounts still sign in", async () => {
    await post("/sign-up/email", ann);
    const closed = build(false);
    const other = await post("/sign-up/email", { ...ann, email: "ben@example.com" }, { auth: closed });
    expect(other.status).toBe(400);
    expect(await count(`auth."user"`)).toBe(1);
    expect((await post("/sign-in/email", ann, { auth: closed })).status).toBe(200);
  });

  it("stops one address after five accounts in an hour, on every instance", async () => {
    const statuses: number[] = [];
    // A new instance each time, as on serverless, where memory isn't shared.
    for (let i = 0; i < 6; i++) {
      statuses.push((await post("/sign-up/email", { ...ann, email: `u${i}@example.com` }, { auth: build() })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await post("/sign-up/email", ann, { ip: "192.0.2.2" })).status).toBe(200);
  });
});

describe("signing in", () => {
  it("gives the same answer for a wrong password and an unknown email", async () => {
    await post("/sign-up/email", ann);
    const wrong = await post("/sign-in/email", { ...ann, password: "not the password" });
    const unknown = await post("/sign-in/email", { ...ann, email: "nobody@example.com" });
    expect([wrong.status, await wrong.json()]).toEqual([unknown.status, await unknown.json()]);
    expect(wrong.status).toBe(401);
  });

  it("limits guesses per address", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await post("/sign-in/email", ann)).status;
    expect(last).toBe(429);
  });
});

describe("signing out", () => {
  it("ends the session and queues the end of its live connection", async () => {
    const auth = build();
    const signedUp = await post("/sign-up/email", ann, { auth });
    const { user } = await signedUp.json();
    const cookie = cookieOf(signedUp);
    const headers = new Headers({ cookie });
    expect((await auth.api.getSession({ headers }))?.user.id).toBe(user.id);

    expect((await post("/sign-out", {}, { auth, cookie })).status).toBe(200);
    // The old cookie is worthless even if someone kept it.
    expect(await auth.api.getSession({ headers })).toBeNull();
    const { rows } = await db.owner.query("SELECT kind, profile_id FROM realtime_jobs");
    expect(rows).toEqual([{ kind: "revoke", profile_id: user.id }]);
  });

  it("reports a failure instead of pretending, and works on the next try", async () => {
    const auth = build();
    const cookie = cookieOf(await post("/sign-up/email", ann, { auth }));
    await db.owner.query("ALTER TABLE realtime_jobs ADD CONSTRAINT broken CHECK (kind <> 'revoke')");
    try {
      const response = await post("/sign-out", {}, { auth, cookie });
      expect(response.status).toBe(500);
      expect(response.headers.getSetCookie()).toEqual([]);
    } finally {
      await db.owner.query("ALTER TABLE realtime_jobs DROP CONSTRAINT broken");
    }
    expect((await post("/sign-out", {}, { auth, cookie })).status).toBe(200);
    expect(await count("auth.session")).toBe(0);
  });

  it("only ends the session on this device", async () => {
    const phone = cookieOf(await post("/sign-up/email", ann));
    const laptop = cookieOf(await post("/sign-in/email", ann));
    await post("/sign-out", {}, { cookie: phone });
    expect(await build().api.getSession({ headers: new Headers({ cookie: laptop }) })).not.toBeNull();
  });

  it("can't be triggered from another site", async () => {
    const cookie = cookieOf(await post("/sign-up/email", ann));
    expect((await post("/sign-out", {}, { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect(await count("auth.session")).toBe(1);
  });
});

it("ends a session on its date, however recently it was used", async () => {
  const auth = build();
  const headers = new Headers({ cookie: cookieOf(await post("/sign-up/email", ann, { auth })) });
  const expiry = async () => (await db.owner.query("SELECT expires_at FROM auth.session")).rows[0].expires_at;
  await db.owner.query("UPDATE auth.session SET expires_at = now() + interval '1 day'");
  const before = await expiry();
  expect(await auth.api.getSession({ headers })).not.toBeNull();
  expect(await expiry()).toEqual(before);
  await db.owner.query("UPDATE auth.session SET expires_at = now() - interval '1 second'");
  expect(await auth.api.getSession({ headers })).toBeNull();
});

it("doesn't let someone change the name behind the profile's back", async () => {
  const cookie = cookieOf(await post("/sign-up/email", ann));
  expect((await post("/update-user", { name: "Someone else" }, { cookie })).status).toBe(404);
});

describe("the two roles", () => {
  it.each(["profiles", "clubs", "conversations", "messages", "realtime_jobs"])("auth can't read %s", async (table) => {
    await expect(db.auth.execute(`SELECT FROM ${table}`)).rejects.toMatchObject({ cause: { code: "42501" } });
  });

  it.each([`"user"`, "session", "account", "verification", "rate_limit"])(
    "the app can't read auth.%s",
    async (table) => {
      await expect(db.raw.query(`SELECT FROM auth.${table}`)).rejects.toMatchObject({ code: "42501" });
    },
  );
});
