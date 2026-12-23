import type { AuthContext, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, formCsrfMiddleware } from "better-auth/api";
import { generateRandomString } from "better-auth/crypto";
import { z } from "zod";
import type { EmailKind } from "./allowance.ts";
import { choosePassword, STAYS, writeLink } from "./choose.ts";
import { alreadySignedUp, finishSignUp, newPassword } from "./emails.ts";
import { inviteFrom, MAX_NAME, providerFrom, withInvite } from "./rules.ts";
import type { Database } from "../db/client.ts";
import { isFull } from "./room.ts";
import type { Send } from "./sender.ts";

const ONE_HOUR = 60 * 60 * 1000;

const email = z.email().max(254).toLowerCase();
const next = z.string().optional();
const signUpBody = z.object({ name: z.string(), email, next });
const forgotBody = z.object({ email, next });
const chooseBody = z.object({ token: z.string().min(1), password: z.string() });

const identifier = (token: string) => `choose-password:${token}`;

type Options = {
  db: Database;
  siteURL: string;
  signUpOpen: boolean;
  /** Null without a sender. */
  send: Send | null;
  takeAllowance: (address: string, kind: EmailKind) => Promise<boolean>;
  /** Runs work once the answer is out, so how long it takes tells nobody whether an address has an account. */
  later: (work: () => Promise<void>) => void;
};

const refuse = (code: string, message: string) => new APIError("BAD_REQUEST", { code, message });
const signUpClosed = () => refuse("SIGN_UP_CLOSED", "New accounts are closed at the moment.");
const badLink = () => refuse("INVALID_LINK", "This link has expired or was used already.");

/**
 * Signing up and forgetting a password, through one kind of emailed link. Nobody types a password at sign-up: with
 * one, a stranger could register your address with theirs, and your click on the link would switch it on.
 * The account itself is only made when the link is used, so a sign-up nobody finishes leaves nothing behind.
 */
export function passwordLinks({ db, siteURL, signUpOpen, send, takeAllowance, later }: Options) {
  const url = (path: string, invite: string | null) => new URL(withInvite(path, invite), siteURL).href;

  async function createLink(context: AuthContext, address: string, name: string | null, invite: string | null) {
    const token = generateRandomString(32, "a-z", "A-Z", "0-9");
    await context.internalAdapter.createVerificationValue({
      identifier: identifier(token),
      value: writeLink(address, name),
      expiresAt: new Date(Date.now() + ONE_HOUR),
    });
    // Behind a "#", which browsers keep to themselves: the secret never shows up in a server's log.
    return `${url("/choose-password", invite)}#token=${token}`;
  }

  const inBackground = (work: () => Promise<void>) =>
    later(() =>
      work().catch((error: { code?: unknown; name?: unknown }) => {
        // Never the message: it can hold the address.
        console.error("Email not sent:", error?.code ?? error?.name ?? "unknown reason");
      }),
    );

  return {
    id: "password-links",
    endpoints: {
      startSignUp: createAuthEndpoint(
        "/start-sign-up",
        { method: "POST", use: [formCsrfMiddleware], body: signUpBody },
        async (ctx) => {
          if (!signUpOpen || !send || (await isFull(db))) throw signUpClosed();
          const name = ctx.body.name.trim();
          if (name.length === 0 || name.length > MAX_NAME) {
            throw refuse("INVALID_NAME", `Your name needs 1 to ${MAX_NAME} characters.`);
          }
          const { email: address } = ctx.body;
          const invite = inviteFrom(ctx.body.next);
          inBackground(async () => {
            if (await ctx.context.internalAdapter.findUserByEmail(address)) {
              if (!(await takeAllowance(address, "already-signed-up"))) return;
              const urls = { signIn: url("/sign-in", invite), forgot: url("/forgot-password", invite) };
              return send(alreadySignedUp(address, urls));
            }
            if (!(await takeAllowance(address, "finish-sign-up"))) return;
            await send(finishSignUp(address, await createLink(ctx.context, address, name, invite)));
          });
          return ctx.json({ ok: true });
        },
      ),

      forgotPassword: createAuthEndpoint(
        "/forgot-password",
        { method: "POST", use: [formCsrfMiddleware], body: forgotBody },
        async (ctx) => {
          if (!send) throw refuse("NO_SENDER", "We can’t send email at the moment.");
          const { email: address } = ctx.body;
          const invite = inviteFrom(ctx.body.next);
          inBackground(async () => {
            const found = await ctx.context.internalAdapter.findUserByEmail(address, { includeAccounts: true });
            if (!found) return;
            if (!(await takeAllowance(address, "new-password"))) return;
            // Linking is off, so there is at most one.
            const ending = providerFrom(
              found.accounts.find(({ providerId }) => !STAYS.includes(providerId))?.providerId,
            );
            await send(newPassword(address, await createLink(ctx.context, address, null, invite), ending));
          });
          return ctx.json({ ok: true });
        },
      ),

      choosePassword: createAuthEndpoint(
        "/choose-password",
        { method: "POST", use: [formCsrfMiddleware], body: chooseBody },
        async (ctx) => {
          const { internalAdapter, password } = ctx.context;
          const { minPasswordLength: min, maxPasswordLength: max } = password.config;
          if (ctx.body.password.length < min || ctx.body.password.length > max) {
            throw refuse("INVALID_PASSWORD_LENGTH", `Your password needs ${min} to ${max} characters.`);
          }
          const id = identifier(ctx.body.token);
          // Checked again where it is used up. This saves the slow hashing when the link is no good.
          const link = await internalAdapter.findVerificationValue(id);
          if (!link) throw badLink();
          const chosen = await choosePassword(db, link, { hash: await password.hash(ctx.body.password), signUpOpen });
          if (chosen === "sign-up-closed") throw signUpClosed();
          if (chosen === "bad-link") throw badLink();
          return ctx.json({ ok: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
