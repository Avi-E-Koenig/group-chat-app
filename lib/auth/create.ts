import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Database } from "../db/client.ts";
import { MAX_NAME, MIN_PASSWORD } from "./rules.ts";
import * as schema from "./schema.ts";

const before = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/sign-up/email") {
    const name = String(ctx.body?.name ?? "").trim();
    if (name.length === 0 || name.length > MAX_NAME) {
      throw new APIError("BAD_REQUEST", { message: `Your name needs 1 to ${MAX_NAME} characters.` });
    }
  }
  if (ctx.path === "/sign-out") {
    // Better Auth catches a failed delete and still answers "signed out", which leaves the session usable by anyone
    // who has the cookie. Deleting it here first turns that into an error the person sees.
    const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
    if (token) await ctx.context.internalAdapter.deleteSession(token);
  }
});

/** Takes its settings as arguments so the tests can run the real thing against their own database. */
export function createAuth(
  db: Database,
  config: { baseURL: string; trustedOrigins?: string[]; secret: string; signUpOpen: boolean },
) {
  return betterAuth({
    appName: "Usuals",
    baseURL: config.baseURL,
    trustedOrigins: config.trustedOrigins,
    secret: config.secret,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.signUpOpen,
      minPasswordLength: MIN_PASSWORD,
    },
    // A fixed 30 days. Pages can't set cookies, so extending the session there would leave the cookie behind.
    session: { expiresIn: 60 * 60 * 24 * 30, disableSessionRefresh: true },
    hooks: { before },
    // The name people see lives in the profile, and this would only change Better Auth's copy.
    disabledPaths: ["/update-user"],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/sign-up/email": { window: 60 * 60, max: 5 },
        "/sign-in/email": { window: 60, max: 10 },
      },
    },
    advanced: {
      // Vercel sets this header itself and drops whatever the visitor sent, so it can't be faked there.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
      // Already the default, except under a test runner, where Better Auth would quietly turn it off.
      disableOriginCheck: false,
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
