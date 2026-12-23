import { describe, expect, it } from "vitest";
import { readAuthSettings } from "./settings.ts";

const complete = {
  AUTH_DATABASE_URL: "postgres://auth",
  BETTER_AUTH_SECRET: "s".repeat(32),
  BETTER_AUTH_URL: "https://usuals.example",
};
const sender = { SMTP_HOST: "smtp.example", SMTP_USER: "u", SMTP_PASSWORD: "p", EMAIL_FROM: "a@b.example" };
const vercel = { VERCEL_URL: "usuals-abc.vercel.app", VERCEL_BRANCH_URL: "usuals-git-x.vercel.app" };

describe("readAuthSettings", () => {
  it("reads complete settings, with sign-up closed unless it is opened and email can be sent", () => {
    expect(readAuthSettings(complete)).toMatchObject({ baseURL: "https://usuals.example", signUpOpen: false });
    expect(readAuthSettings({ ...complete, ...sender, SIGN_UP_OPEN: "" }).signUpOpen).toBe(false);
    expect(readAuthSettings({ ...complete, SIGN_UP_OPEN: "true" })).toMatchObject({ signUpOpen: false, sender: null });
    expect(readAuthSettings({ ...complete, ...sender, SIGN_UP_OPEN: "true" }).signUpOpen).toBe(true);
  });

  it("uses Vercel's address on a preview only", () => {
    const rest = { ...complete, BETTER_AUTH_URL: undefined };
    expect(readAuthSettings({ ...rest, ...vercel, VERCEL_ENV: "preview" })).toMatchObject({
      baseURL: "https://usuals-abc.vercel.app",
      trustedOrigins: ["https://usuals-git-x.vercel.app"],
    });
    for (const VERCEL_ENV of ["production", undefined]) {
      expect(() => readAuthSettings({ ...rest, ...vercel, VERCEL_ENV })).toThrow(/Missing: BETTER_AUTH_URL$/);
    }
  });

  it("has a provider only with both its keys", () => {
    const providers = (env: object) => readAuthSettings({ ...complete, ...env }).providers;
    const google = { GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs" };
    const discord = { DISCORD_CLIENT_ID: "d", DISCORD_CLIENT_SECRET: "ds" };
    expect(providers({})).toEqual({});
    expect(providers(google)).toEqual({ google: { clientId: "g", clientSecret: "gs" } });
    expect(providers({ ...google, ...discord })).toMatchObject({ discord: { clientId: "d", clientSecret: "ds" } });
    expect(providers({ GOOGLE_CLIENT_ID: "g", DISCORD_CLIENT_SECRET: "ds" })).toEqual({});
    expect(providers({ ...discord, DISCORD_CLIENT_ID: "" })).toEqual({});
  });

  it("names everything that is missing, blank ones too", () => {
    expect(() => readAuthSettings({ BETTER_AUTH_URL: "" })).toThrow(
      /Missing: AUTH_DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL$/,
    );
  });

  it("refuses a short secret without repeating it", () => {
    const refused = () => readAuthSettings({ ...complete, BETTER_AUTH_SECRET: "hunter2" });
    expect(refused).toThrow(/at least 32 characters/);
    expect(refused).not.toThrow(/hunter2/);
  });
});
