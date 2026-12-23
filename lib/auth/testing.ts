import type { Database } from "../db/client.ts";
import { createAuth } from "./create.ts";
import type { Email } from "./emails.ts";
import type { ProviderKeys } from "./providers.ts";
import type { Send } from "./sender.ts";

export const ORIGIN = "http://localhost:3000";
const KEYS = { clientId: "test-client", clientSecret: "test-secret" };

/** The real Better Auth, with its emails kept in a list, and what it does after answering held until `finish()`. */
export function authFor(
  { auth: db }: { auth: Database },
  {
    signUpOpen = true,
    send,
    providers = { google: KEYS, github: KEYS, discord: KEYS },
  }: { signUpOpen?: boolean; send?: Send | null; providers?: ProviderKeys } = {},
) {
  const emails: Email[] = [];
  const waiting: (() => Promise<void>)[] = [];
  const auth = createAuth(db, {
    baseURL: ORIGIN,
    secret: "only-for-tests-only-for-tests-only",
    signUpOpen,
    providers,
    send: send === undefined ? async (email) => void emails.push(email) : send,
    later: (work) => void waiting.push(work),
  });

  /** Through the real HTTP handler, where the limits and the origin check live. */
  const post = (path: string, body: object, { cookie = "", ip = "192.0.2.1", origin = ORIGIN } = {}) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, "x-forwarded-for": ip, ...(cookie && { cookie }) },
        body: JSON.stringify(body),
      }),
    );
  const finish = async () => {
    for (const work of waiting.splice(0)) await work();
  };
  /** Asks for a link and opens the email. Undefined when none came. */
  const askForLink = async (path: "/start-sign-up" | "/forgot-password", body: object, from?: { ip: string }) => {
    emails.length = 0;
    await post(path, body, from);
    await finish();
    return emails[0] && linkIn(emails[0]);
  };

  return { auth, emails, waiting, post, finish, askForLink };
}

/** The first link in an email. */
export const linkIn = ({ text }: { text: string }) => new URL(/https?:\S+/.exec(text)![0]);
export const tokenIn = (link: URL | undefined) => link && new URLSearchParams(link.hash.slice(1)).get("token");

export const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

/** Signs up, chooses the password through the email, and answers with the sign-in. */
export async function newcomer(
  { askForLink, post }: ReturnType<typeof authFor>,
  { name, email, password }: { name: string; email: string; password: string },
): Promise<Response> {
  const token = tokenIn(await askForLink("/start-sign-up", { name, email }));
  await post("/choose-password", { token, password });
  return post("/sign-in/email", { email, password });
}
