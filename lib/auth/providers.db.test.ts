import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, fillMonth, type TestDb } from "../db/testing.ts";
import { limitsAt } from "../domain/live-limit.ts";
import { backFrom, type Claims, claimsFor, withFakeProviders } from "./providers-fake.ts";
import { type Provider, PROVIDERS } from "./rules.ts";
import { authFor, cookieOf, newcomer, ORIGIN, tokenIn } from "./testing.ts";

let db: TestDb;
let site: ReturnType<typeof authFor>;

beforeAll(async () => {
  db = await createTestDb();
  vi.stubGlobal(
    "fetch",
    withFakeProviders(() => Promise.reject(new Error("The tests stay offline"))),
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

const person = { id: "80351110224678", name: "Ann", email: "Ann@example.com" };
const ann = claimsFor("google", person);
const discordAnn = claimsFor("discord", person);
const password = "correct horse";
const INVITE = `/join/${"a1".repeat(16)}`;
const count = async (table: string) => (await db.owner.query(`SELECT FROM ${table}`)).rowCount;
const askFor = (provider: Provider) => ({
  provider,
  callbackURL: "/app",
  errorCallbackURL: `/sign-in?from=${provider}`,
});
const ask = askFor("google");
const discord = { body: askFor("discord") };
const gitHubAnn = claimsFor("github", person);
const github = { body: askFor("github") };
const start = (body: object = ask, on = site) => on.post("/sign-in/social", body);
const open = (url: string, cookie: string, on = site, ip = "192.0.2.1") =>
  on.auth.handler(new Request(url, { headers: { cookie, "x-forwarded-for": ip } }));

/** To their page and back, as this person. */
async function comeBack(claims: Claims, { on = site, body = ask } = {}) {
  const started = await start(body, on);
  const { url } = await started.json();
  return open(backFrom(url, claims), cookieOf(started), on);
}
const goesTo = (response: Response) => response.headers.get("location");
/** Refused with this code, and without a session. */
async function expectRefused(response: Response, code: string) {
  expect(new URL(goesTo(response)!, ORIGIN).searchParams.get("error")).toBe(code);
  expect(new URL(goesTo(response)!, ORIGIN).pathname).toBe("/sign-in");
  expect(await count("auth.session")).toBe(0);
}

describe.each(Object.keys(PROVIDERS) as Provider[])("continuing with %s", (provider) => {
  const body = askFor(provider);
  const theirs = claimsFor(provider, person);

  it("makes an account and signs in, and finds it again the next time", async () => {
    const first = await comeBack(theirs, { body });
    expect(goesTo(first)).toBe("/app");
    const headers = new Headers({ cookie: cookieOf(first) });
    const session = await site.auth.api.getSession({ headers });
    const { rows } = await db.owner.query("SELECT id, display_name FROM profiles");
    expect(rows).toEqual([{ id: session!.user.id, display_name: "Ann" }]);

    // By their number for the person, so a new address or name there changes nothing here.
    const again = await comeBack(claimsFor(provider, { ...person, email: "new@example.com", name: "Someone else" }), {
      body,
    });
    expect((await site.auth.api.getSession({ headers: new Headers({ cookie: cookieOf(again) }) }))?.user).toMatchObject(
      { id: session!.user.id, email: "ann@example.com", name: "Ann" },
    );
    expect(await count(`auth."user"`)).toBe(1);
  });

  it("keeps no picture and nothing that opens the account there", async () => {
    for (let i = 0; i < 2; i++) {
      await comeBack(theirs, { body });
      const { rows } = await db.owner.query(`SELECT * FROM auth.account`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ provider_id: provider, account_id: person.id });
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
    await comeBack(
      { ...claimsFor(provider, { ...person, name: "" }), name, global_name: name, username: "", login: "" },
      { body },
    );
    expect((await db.owner.query("SELECT display_name FROM profiles")).rows).toEqual([{ display_name: expected }]);
  });

  it("lands on the invite, also when something goes wrong", async () => {
    const back = `/sign-in?from=${provider}&${new URLSearchParams({ next: INVITE })}`;
    const invited = { body: { ...body, callbackURL: INVITE, errorCallbackURL: back } };
    expect(goesTo(await comeBack(claimsFor(provider, { ...person, confirmed: false }), invited))).toBe(
      `${back}&error=email_not_found`,
    );
    expect(goesTo(await comeBack(theirs, invited))).toBe(INVITE);
  });

  it("signs out like any other session", async () => {
    const cookie = cookieOf(await comeBack(theirs, { body }));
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

  it.each(["google", "github", "discord"] as const)("new accounts from %s once the month is full", async (provider) => {
    await comeBack(ann);
    await db.owner.query("DELETE FROM auth.session");
    await fillMonth(db.owner, limitsAt(new Date()).signUps);
    const ben = { ...person, id: "90462221335789", name: "Ben", email: "ben@example.com" };
    await expectRefused(await comeBack(claimsFor(provider, ben), { body: askFor(provider) }), "signup_disabled");
    expect(await count(`auth."user"`)).toBe(1);
    expect(goesTo(await comeBack(ann))).toBe("/app");
    await db.owner.query("TRUNCATE live_users");
  });

  it.each([
    ["asking to sign up", { requestSignUp: true }],
    ["more access", { scopes: ["https://mail.google.com/"] }],
    ["other parameters", { additionalParams: { prompt: "none" } }],
    ["a token of one's own", { idToken: { token: "a.b.c" } }],
    ["another way back", { callbackURL: "https://evil.example" }],
    ["another page of ours", { callbackURL: "/app/somewhere" }],
    ["another page for errors", { errorCallbackURL: "/sign-in?from=google&next=//evil.example" }],
    ["the other one's page for errors", { errorCallbackURL: "/sign-in?from=discord" }],
    ["a provider we don't have", { provider: "gitlab", errorCallbackURL: "/sign-in?from=gitlab" }],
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
    const back = backFrom(url, ann);
    await expectRefused(await open(back, ""), "state_mismatch");
    await expectRefused(await open(`${back}x`, cookieOf(started)), "state_mismatch");
    expect(goesTo(await open(back, cookieOf(started)))).toBe("/app");
    await db.owner.query("DELETE FROM auth.session");
    await expectRefused(await open(back, cookieOf(started)), "state_mismatch");
  });

  it("everything, without the keys", async () => {
    const off = authFor(db, { providers: {} });
    expect((await start(ask, off)).status).toBe(404);
    const { url } = await (await start()).json();
    const response = await open(backFrom(url, ann), "", off);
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

describe("GitHub", () => {
  const address = (email: string, primary: boolean, verified: boolean) => ({ email, primary, verified });

  it("needs the main address to be confirmed, whatever else is there", async () => {
    for (const emails of [
      [],
      [address("ann@example.com", true, false), address("other@example.com", false, true)],
      [address("public@example.com", false, true)],
    ]) {
      await expectRefused(await comeBack({ ...gitHubAnn, emails }, github), "email_not_found");
    }
    expect(await count(`auth."user"`)).toBe(0);
  });

  it("takes the main address, not the one on the public profile", async () => {
    await comeBack(gitHubAnn, github);
    expect((await db.owner.query(`SELECT email, email_verified FROM auth."user"`)).rows).toEqual([
      { email: "ann@example.com", email_verified: true },
    ]);
  });

  it.each([
    ["an error for the addresses", { emails: { message: "Down" } }],
    ["half an address", { emails: [{ primary: true, verified: true }] }],
    ["something else for an address", { emails: [{ ...address("", true, true), email: { a: 1 } }] }],
    ["nothing for whether it's confirmed", { emails: [{ email: "ann@example.com", primary: true }] }],
    ["no number", { id: undefined }],
    ["a number that isn't one", { id: "7" }],
    ["a number too big to tell apart", { id: 2 ** 53 }],
  ])("refuses an answer with %s, and doesn't blame the address", async (_name, change) => {
    await expectRefused(await comeBack({ ...gitHubAnn, ...change }, github), "unable_to_get_user_info");
    expect(await count(`auth."user"`)).toBe(0);
  });

  it("says the same when GitHub is down", async () => {
    const working = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) =>
      new Request(input, init).url.startsWith("https://api.github.com")
        ? Promise.resolve(Response.json({ message: "Down" }, { status: 503 }))
        : working(input, init),
    );
    try {
      await expectRefused(await comeBack(gitHubAnn, github), "unable_to_get_user_info");
    } finally {
      vi.stubGlobal("fetch", working);
    }
  });

  it("refuses an address with an account", async () => {
    await comeBack(ann);
    await db.owner.query("DELETE FROM auth.session");
    await expectRefused(await comeBack(gitHubAnn, github), "account_not_linked");
    expect(await count("auth.account")).toBe(1);
  });

  it("asks for nothing but the addresses, and each time who is signing in", async () => {
    const { url } = await (await start(github.body)).json();
    expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({
      prompt: "select_account",
      scope: "user:email",
      code_challenge_method: "S256",
    });
  });

  it("uses the username without a name", async () => {
    await comeBack({ ...gitHubAnn, name: null }, github);
    expect((await db.owner.query("SELECT display_name FROM profiles")).rows).toEqual([{ display_name: "a_username" }]);
  });
});

describe("Discord", () => {
  it("needs a confirmed address, and refuses one with an account", async () => {
    await expectRefused(await comeBack({ ...discordAnn, verified: false }, discord), "email_not_found");
    await expectRefused(await comeBack({ ...discordAnn, verified: undefined }, discord), "email_not_found");
    await expectRefused(await comeBack({ ...discordAnn, email: null }, discord), "email_not_found");
    await comeBack(ann);
    await db.owner.query("DELETE FROM auth.session");
    await expectRefused(await comeBack(discordAnn, discord), "account_not_linked");
    expect(await count("auth.account")).toBe(1);
  });

  it("asks each time who is signing in", async () => {
    const { url } = await (await start(discord.body)).json();
    expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({ prompt: "consent", scope: "identify email" });
  });

  it("uses the username without a display name", async () => {
    await comeBack({ ...discordAnn, global_name: null }, discord);
    expect((await db.owner.query("SELECT display_name FROM profiles")).rows).toEqual([{ display_name: "a_username" }]);
  });
});

describe.each(["github", "discord"] as const)("%s, which runs no addresses itself", (provider) => {
  const back = () => comeBack(claimsFor(provider, person), { body: askFor(provider) });
  const forgot = () => site.askForLink("/forgot-password", { email: "ann@example.com" });
  const choose = async (link: URL | undefined) =>
    (await site.post("/choose-password", { token: tokenIn(link), password })).status;

  it("no longer opens an account whose address someone else has proven to have, and the email says so", async () => {
    await back();
    const link = await forgot();
    expect(site.emails[0]!.text).toContain(`It also ends signing in with ${PROVIDERS[provider]}.`);
    expect(await choose(link)).toBe(200);
    await expectRefused(await back(), "account_not_linked");
    expect((await site.post("/sign-in/email", { email: "ann@example.com", password })).status).toBe(200);
    await forgot();
    expect(site.emails[0]!.text).not.toContain("It also ends");
  });

  it("leaves no session to someone coming back while the password is chosen", async () => {
    await back();
    const link = await forgot();
    const blocker = await db.owner.connect();
    const waiting = async (howMany: number) =>
      vi.waitFor(async () => {
        const { rowCount } = await db.owner.query(
          "SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        expect(rowCount).toBe(howMany);
      });
    let late: Promise<Response>;
    let chosen: Promise<number>;
    try {
      // They were found by their number there, and the session is about to be stored.
      await blocker.query("BEGIN; LOCK TABLE auth.session IN SHARE MODE");
      late = back();
      await waiting(1);
      chosen = choose(link);
      await waiting(2);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    expect(await chosen).toBe(200);
    const refused = await late;
    expect(goesTo(refused)).toContain("error=account_not_linked");
    // The last word on the session's cookie is that it goes.
    const cookies = refused.headers.getSetCookie().filter((cookie) => cookie.includes("session_token="));
    expect(cookies.at(-1)).toMatch(/session_token=;.*Max-Age=0/i);
    expect(await count("auth.session")).toBe(0);
  });
});
