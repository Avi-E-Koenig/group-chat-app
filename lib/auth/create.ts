import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import type { Database } from "../db/client.ts";
import { takeAllowance } from "./allowance.ts";
import { passwordLinks } from "./links.ts";
import { type ProviderKeys, socialProviders } from "./providers.ts";
import { isFull } from "./room.ts";
import { errorPage, inviteFrom, MIN_PASSWORD, providerFrom } from "./rules.ts";
import * as schema from "./schema.ts";
import type { Send } from "./sender.ts";

/** Asked before a provider's callback starts: inside, its transaction would wait for a second connection. */
const fullFor = new WeakMap<Request, boolean>();

const beforeWith = (db: Database) =>
  createAuthMiddleware(async (ctx) => {
    if (ctx.path === "/callback/:id" && ctx.request) fullFor.set(ctx.request, await isFull(db));
    if (ctx.path === "/sign-out") {
      // Better Auth catches a failed delete and still answers "signed out", which leaves the session usable by anyone
      // who has the cookie. Deleting it here first turns that into an error the person sees.
      const token = await ctx.getSignedCookie(ctx.context.authCookies.sessionToken.name, ctx.context.secret);
      if (token) await ctx.context.internalAdapter.deleteSession(token);
    }
    if (ctx.path === "/sign-in/social") {
      // Better Auth would also take scopes to ask for, extra parameters, or a token in place of the provider's page.
      const { provider: given, callbackURL, errorCallbackURL, ...more } = ctx.body ?? {};
      const provider = providerFrom(given);
      const invite = inviteFrom(callbackURL);
      const expected =
        provider && callbackURL === (invite ?? "/app") && errorCallbackURL === errorPage(provider, invite);
      if (!expected || Object.keys(more).length > 0) {
        throw new APIError("BAD_REQUEST", { code: "UNEXPECTED_REQUEST", message: "That didn’t work. Try again." });
      }
    }
  });

/** Without the details: a failed query comes with its values, which can be an address or a name. */
function log(level: string, message: string, ...details: unknown[]) {
  const reasons = details.map((detail) => {
    const { code, name, cause } = (detail ?? {}) as { code?: unknown; name?: unknown; cause?: { code?: unknown } };
    return detail instanceof Error ? (cause?.code ?? code ?? name) : undefined;
  });
  console[level === "error" ? "error" : "warn"]("Better Auth:", message, ...reasons.filter(Boolean));
}

/** Longer than any sign-in takes. */
const JUST_NOW_MS = 5 * 60 * 1000;

const after = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/callback/:id" && ctx.context.newSession) {
    // The same for a provider: choosing a password may have disconnected it while they were coming back.
    const { session, user } = ctx.context.newSession;
    const accounts = await ctx.context.internalAdapter.findAccounts(user.id);
    if (accounts.some(({ providerId }) => providerId === ctx.params?.id)) return;
    await ctx.context.internalAdapter.deleteSession(session.token);
    deleteSessionCookie(ctx);
    ctx.context.newSession = null;
    throw ctx.redirect("/sign-in?error=account_not_linked");
  }
  const signedIn = ctx.path === "/sign-in/email" && ctx.context.newSession;
  if (!signedIn) return;
  // They may have chosen a new password while the old one was being checked. That ended all sessions but this one.
  const { internalAdapter, password } = ctx.context;
  const credential = await internalAdapter.findCredentialAccount(signedIn.user.id);
  if (credential && credential.updatedAt.getTime() < Date.now() - JUST_NOW_MS) return;
  const given = String(ctx.body?.password);
  if (credential?.password && (await password.verify({ hash: credential.password, password: given }))) return;
  await internalAdapter.deleteSession(signedIn.session.token);
  throw new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
});

/** Takes its settings as arguments so the tests can run the real thing against their own database. */
export function createAuth(
  db: Database,
  config: {
    baseURL: string;
    trustedOrigins?: string[];
    secret: string;
    signUpOpen: boolean;
    /** Without one's keys there is no signing in with it. */
    providers?: ProviderKeys;
    /** Leave it out and no email is sent, which also closes sign-up. */
    send?: Send | null;
    /** Runs work after the answer. */
    later?: (work: () => Promise<void>) => void;
  },
) {
  const auth = betterAuth({
    appName: "Usuals",
    baseURL: config.baseURL,
    trustedOrigins: config.trustedOrigins,
    secret: config.secret,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !config.signUpOpen,
      minPasswordLength: MIN_PASSWORD,
      requireEmailVerification: true,
    },
    socialProviders: socialProviders(config.providers ?? {}, config),
    account: {
      // Never by itself: whoever holds an address at one of these would get into an account that was made without them.
      accountLinking: { enabled: false, disableImplicitLinking: true },
      updateAccountOnSignIn: false,
    },
    databaseHooks: {
      user: {
        create: {
          // Only providers get here: an emailed link makes its account itself (`choose.ts`).
          before: async (_user, ctx) => {
            // Closed to requests (`disabledPaths`). The demo accounts are made with it.
            if (ctx?.path === "/sign-up/email") return;
            if (ctx?.request && fullFor.get(ctx.request) === false) return;
            if (ctx) throw ctx.redirect("/sign-in?error=signup_disabled");
            return false;
          },
        },
      },
      account: {
        create: {
          // We only need to know who it is, so nothing that opens their account there is kept.
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
              accessTokenExpiresAt: null,
              refreshTokenExpiresAt: null,
              scope: null,
            },
          }),
        },
      },
    },
    // Thrown to us, or the router would print a failed query in full.
    onAPIError: { errorURL: `${config.baseURL}/sign-in`, throw: true },
    // So a copy of the database holds no working links.
    verification: { storeIdentifier: "hashed" },
    // A fixed 30 days. Pages can't set cookies, so extending the session there would leave the cookie behind.
    session: { expiresIn: 60 * 60 * 24 * 30, disableSessionRefresh: true },
    hooks: { before: beforeWith(db), after },
    plugins: [
      passwordLinks({
        db,
        siteURL: config.baseURL,
        signUpOpen: config.signUpOpen,
        send: config.send ?? null,
        takeAllowance: (address, kind) => takeAllowance(db, address, kind),
        later: config.later ?? ((work) => void work()),
      }),
    ],
    disabledPaths: [
      // The name people see lives in the profile, and this would only change Better Auth's copy.
      "/update-user",
      // Only the emailed link sets a password (`links.ts`). These take one at sign-up, confirm an address as soon as
      // a mail scanner opens the link, or answer sooner for an address without an account.
      "/sign-up/email",
      "/verify-email",
      "/send-verification-email",
      "/request-password-reset",
      "/reset-password",
      "/change-password",
      // Nothing here uses these. Two of them connect an account to a provider or disconnect it.
      "/link-social",
      "/unlink-account",
      "/list-accounts",
      "/account-info",
      "/get-access-token",
      "/refresh-token",
      // Errors go to our own sign-in page.
      "/error",
    ],
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/start-sign-up": { window: 60 * 60, max: 5 },
        "/forgot-password": { window: 60 * 60, max: 5 },
        "/choose-password": { window: 60, max: 10 },
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-in/social": { window: 60, max: 10 },
        // Every one of these asks the provider, and may make an account.
        "/callback/*": { window: 60, max: 10 },
      },
    },
    advanced: {
      // Vercel sets this header itself and drops whatever the visitor sent, so it can't be faked there.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
      // Already the default, except under a test runner, where Better Auth would quietly turn it off.
      disableOriginCheck: false,
    },
    logger: { level: "warn", log },
    telemetry: { enabled: false },
  });
  const handler = async (request: Request) => {
    try {
      return await auth.handler(request);
    } catch (error) {
      log("error", `Failed at ${new URL(request.url).pathname}`, error);
      return new Response(null, { status: 500 });
    }
  };
  return { ...auth, handler };
}

export type Auth = ReturnType<typeof createAuth>;
