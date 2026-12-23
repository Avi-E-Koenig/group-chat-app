import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../db/testing.ts";
import { backFromGoogle, type GoogleClaims, withFakeGoogle } from "./google-fake.ts";
import { authFor, cookieOf, newcomer, ORIGIN, tokenIn } from "./testing.ts";

let db: TestDb;
let site: ReturnType<typeof authFor>;

beforeAll(async () => {
  db = await createTestDb();
  vi.stubGlobal(
    "fetch",
    withFakeGoogle(() => Promise.reject(new Error("The tests stay offline"))),
  );
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await db.drop();
});
beforeEach(async () => {
  await db.owner.query(
    `TRUNCATE auth."user", auth.rate_limit, auth.verification, auth.email_log, profiles, realtime_jobs CASCADE`,
  );
  site = authFor(db);
});

const ann = {
  sub: "google-ann",
  email: "Ann@example.com",
  hd: "example.com",
  email_verified: true,
  name: "Ann",
  picture: "https://x/y",
};
const password = "correct horse";
const INVITE = `/join/${"a1".repeat(16)}`;
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;
const ask = { provider: "google", callbackURL: "/app", errorCallbackURL: "/sign-in" };
const start = (body: object = ask, on = site) => on.post("/sign-in/social", body);
const open = (url: string, cookie: string, on = site, ip = "192.0.2.1") =>
  on.auth.handler(new Request(url, { headers: { cookie, "x-forwarded-for": ip } }));

/** To Google and back, as this person. */
async function comeBack(claims: GoogleClaims, { on = site, body = ask } = {}) {
  const started = await start(body, on);
  const { url } = await started.json();
  return open(backFromGoogle(url, claims), cookieOf(started), on);
}
const goesTo = (response: Response) => response.headers.get("location");
/** Refused with this code, and without a session. */
async function expectRefused(response: Response, code: string) {
  expect(new URL(goesTo(response)!, ORIGIN).searchParams.get("error")).toBe(code);
  expect(new URL(goesTo(response)!, ORIGIN).pathname).toBe("/sign-in");
  expect(await count("auth.session")).toBe(0);
}

describe("continuing with Google", () => {
  it("makes an account and signs in, and finds it again the next time", async () => {
    const first = await comeBack(ann);
    expect(goesTo(first)).toBe("/app");
    const headers = new Headers({ cookie: cookieOf(first) });
    const session = await site.auth.api.getSession({ headers });
    const { rows } = await db.owner.query("SELECT id, display_name FROM profiles");
    expect(rows).toEqual([{ id: session!.user.id, display_name: "Ann" }]);

    // By Google's number, so a new address or name there changes nothing here.
    const again = await comeBack({ ...ann, email: "new@example.com", name: "Someone else" });
    expect((await site.auth.api.getSession({ headers: new Headers({ cookie: cookieOf(again) }) }))?.user).toMatchObject(
      { id: session!.user.id, email: "ann@example.com", name: "Ann" },
    );
    expect(await count(`auth."user"`)).toBe(1);
  });

  it("keeps no picture and nothing that opens the Google account", async () => {
    for (let i = 0; i < 2; i++) {
      await comeBack(ann);
      const { rows } = await db.owner.query(`SELECT * FROM auth.account`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ provider_id: "google", account_id: ann.sub });
      for (const column of ["access_token", "refresh_token", "id_token", "scope", "access_token_expires_at"]) {
        expect(rows[0][column], column).toBeNull();
      }
      expect((await db.owner.query(`SELECT image FROM auth."user"`)).rows).toEqual([{ image: null }]);
    }
  });

  it.each([
    [undefined, "New member"],
    ["   ", "New member"],
    [`  ${"x".repeat(80)}`, "x".repeat(60)],
    [`${"x".repeat(59)}😀`, "x".repeat(59)],
  ])("turns the name %j into %j", async (name, expected) => {
    await comeBack({ ...ann, name });
    expect((await db.owner.query("SELECT display_name FROM profiles")).rows).toEqual([{ display_name: expected }]);
  });

  it("lands on the invite, also when something goes wrong", async () => {
    const back = `/sign-in?${new URLSearchParams({ next: INVITE })}`;
    const body = { ...ask, callbackURL: INVITE, errorCallbackURL: back };
    expect(goesTo(await comeBack({ ...ann, email_verified: false }, { body }))).toBe(`${back}&error=email_not_found`);
    expect(goesTo(await comeBack(ann, { body }))).toBe(INVITE);
  });

  it("signs out like any other session", async () => {
    const cookie = cookieOf(await comeBack(ann));
    expect((await site.post("/sign-out", {}, { cookie })).status).toBe(200);
    expect(await site.auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  });
});

describe("what is refused", () => {
  it("an address that Google hasn't confirmed, whether or not it has an account", async () => {
    await expectRefused(await comeBack({ ...ann, email_verified: false }), "email_not_found");
    await expectRefused(await comeBack({ ...ann, email_verified: undefined }), "email_not_found");
    await expectRefused(await comeBack({ ...ann, email: undefined }), "email_not_found");
    expect(await count(`auth."user"`)).toBe(0);
    await newcomer(site, { name: "Ann", email: "ann@example.com", password });
    await db.owner.query("DELETE FROM auth.session");
    await expectRefused(await comeBack({ ...ann, email_verified: false }), "email_not_found");
  });

  it("an address that Google doesn't run, though it once confirmed it", async () => {
    const outside = { ...ann, hd: undefined };
    await expectRefused(await comeBack(outside), "email_not_found");
    await expectRefused(await comeBack({ ...outside, email: "ann@gmail.com.example" }), "email_not_found");
    await expectRefused(await comeBack({ ...outside, email: "ann@notgmail.com" }), "email_not_found");
    expect(await count(`auth."user"`)).toBe(0);
    expect(goesTo(await comeBack({ ...outside, email: "Ann@Gmail.com" }))).toBe("/app");
  });

  it("a second account for the same person, when two sign-ins arrive at once", async () => {
    const both = ["one@example.com", "two@example.com", "three@example.com"];
    await Promise.all(both.map((email) => comeBack({ ...ann, email })));
    expect(await count("auth.account")).toBe(1);
    expect(await count(`auth."user"`)).toBe(1);
    expect(await count("profiles")).toBe(1);
  });

  it("the same extras under another spelling of the path", async () => {
    for (const path of ["/sign-in/social/", "//sign-in/social", "/sign-in/%73ocial", "/Sign-In/social"]) {
      expect((await site.post(path, { ...ask, scopes: ["x"] })).ok, path).toBe(false);
    }
    expect(await count("auth.verification")).toBe(0);
  });

  it("showing an address in the log", async () => {
    const lines = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.owner.query("ALTER TABLE profiles ADD CONSTRAINT broken CHECK (display_name <> 'Ann')");
    try {
      await expectRefused(await comeBack(ann), "unable_to_create_user");
      expect(lines.mock.calls).toEqual([["Better Auth:", expect.any(String), "23514"], expect.any(Array)]);
      expect(JSON.stringify(lines.mock.calls)).not.toMatch(/ann/i);
    } finally {
      lines.mockRestore();
      await db.owner.query("ALTER TABLE profiles DROP CONSTRAINT broken");
    }
  });

  it.each([true, false])("an address with a password account (confirmed: %s)", async (confirmed) => {
    await newcomer(site, { name: "Ann", email: "ann@example.com", password });
    await db.owner.query("DELETE FROM auth.session");
    await db.owner.query(`UPDATE auth."user" SET email_verified = $1`, [confirmed]);
    await expectRefused(await comeBack(ann), "account_not_linked");
    expect(await count("auth.account")).toBe(1);
    expect((await db.owner.query(`SELECT email_verified FROM auth."user"`)).rows).toEqual([
      { email_verified: confirmed },
    ]);
  });

  it("new accounts while sign-up is closed, but not the ones that exist", async () => {
    await comeBack(ann);
    await db.owner.query("DELETE FROM auth.session");
    const closed = authFor(db, { signUpOpen: false });
    await expectRefused(
      await comeBack({ ...ann, sub: "ben", email: "ben@example.com" }, { on: closed }),
      "signup_disabled",
    );
    expect(await count(`auth."user"`)).toBe(1);
    expect(goesTo(await comeBack(ann, { on: closed }))).toBe("/app");
  });

  it.each([
    ["asking to sign up", { requestSignUp: true }],
    ["more access", { scopes: ["https://mail.google.com/"] }],
    ["other parameters", { additionalParams: { prompt: "none" } }],
    ["a token of one's own", { idToken: { token: "a.b.c" } }],
    ["another way back", { callbackURL: "https://evil.example" }],
    ["another page of ours", { callbackURL: "/app/somewhere" }],
    ["another page for errors", { errorCallbackURL: "/sign-in?next=//evil.example" }],
    ["a page for newcomers", { newUserCallbackURL: "/guest" }],
    ["no way back", { callbackURL: undefined }],
  ])("%s", async (_name, change) => {
    const response = await start({ ...ask, ...change });
    // 403 when Better Auth refuses an address elsewhere before we do.
    expect([400, 403]).toContain(response.status);
    expect(await count("auth.verification")).toBe(0);
  });

  it("coming back in another browser, a second time, or with a changed state", async () => {
    const started = await start();
    const { url } = await started.json();
    const back = backFromGoogle(url, ann);
    await expectRefused(await open(back, ""), "state_mismatch");
    await expectRefused(await open(`${back}x`, cookieOf(started)), "state_mismatch");
    expect(goesTo(await open(back, cookieOf(started)))).toBe("/app");
    await db.owner.query("DELETE FROM auth.session");
    await expectRefused(await open(back, cookieOf(started)), "state_mismatch");
  });

  it("everything, without the keys", async () => {
    const off = authFor(db, { google: null });
    expect((await start(ask, off)).status).toBe(404);
    const { url } = await (await start()).json();
    const response = await open(backFromGoogle(url, ann), "", off);
    expect(goesTo(response)).toContain("error=");
    expect(await count(`auth."user"`)).toBe(0);
  });

  it("connecting accounts in any other way", async () => {
    const cookie = cookieOf(await comeBack(ann));
    for (const path of ["/link-social", "/unlink-account", "/get-access-token", "/refresh-token"]) {
      const body = { provider: "google", providerId: "google", callbackURL: "/app" };
      expect((await site.post(path, body, { cookie })).status, path).toBe(404);
    }
    for (const path of ["/list-accounts", "/account-info", "/error"]) {
      expect((await open(`${ORIGIN}/api/auth${path}`, cookie)).status, path).toBe(404);
    }
  });

  it("too many attempts from one address, on every instance", async () => {
    const back = async (ip: string) =>
      (await open(`${ORIGIN}/api/auth/callback/google?state=x&code=y`, "", authFor(db), ip)).status;
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push(await back("192.0.2.1"));
    expect(statuses).toEqual([...Array<number>(10).fill(302), 429]);
    expect(await back("192.0.2.2")).toBe(302);
  });
});

describe("a password next to Google", () => {
  it("can be added through the emailed link, and both work", async () => {
    await comeBack(ann);
    const forgot = await site.askForLink("/forgot-password", { email: "ann@example.com" });
    expect((await site.post("/choose-password", { token: tokenIn(forgot), password })).status).toBe(200);
    expect(await count("auth.session")).toBe(0);
    expect((await site.post("/sign-in/email", { email: "ann@example.com", password })).status).toBe(200);
    expect(goesTo(await comeBack(ann))).toBe("/app");
    expect(await count(`auth."user"`)).toBe(1);
  });

  it("isn't taken over by signing up with the same address", async () => {
    await comeBack(ann);
    await site.askForLink("/start-sign-up", { name: "Rude words", email: "ann@example.com" });
    expect(site.emails).toMatchObject([{ subject: "You already have a Usuals account" }]);
  });
});
