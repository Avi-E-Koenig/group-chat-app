import { type APIRequestContext, expect } from "@playwright/test";

/** Where `scripts/e2e/server.ts` shows the emails it caught. */
const MAILBOX = `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 3210) + 1000}`;

export const PASSWORD = "correct horse";
export const newEmail = () => `${crypto.randomUUID()}@example.com`;

type Mail = { to: string; subject: string; text: string };

/** Waits for the email with this subject and answers with the path its first link leads to. */
export async function linkFrom(email: string, subject: string | RegExp): Promise<string> {
  let found: Mail | undefined;
  await expect(async () => {
    const mails = (await (await fetch(MAILBOX)).json()) as Mail[];
    found = mails.findLast((mail) => mail.to === email && mail.subject.match(subject));
    expect(found).toBeDefined();
  }).toPass({ timeout: 10_000 });
  const { pathname, search, hash } = new URL(/https?:\S+/.exec(found!.text)![0]);
  return pathname + search + hash;
}

/** An account of its own for a test, without going through the pages. Leaves `request` signed in. */
export async function signUp(request: APIRequestContext, name: string): Promise<{ id: string; email: string }> {
  const email = newEmail();
  const post = async (path: string, data: object) => {
    const response = await request.post(`/api/auth${path}`, { data });
    expect(response.status(), path).toBe(200);
    return response.json();
  };
  await post("/start-sign-up", { name, email });
  const link = await linkFrom(email, /Finish/);
  const token = new URLSearchParams(link.split("#")[1]).get("token");
  await post("/choose-password", { token, password: PASSWORD });
  const { user } = await post("/sign-in/email", { email, password: PASSWORD });
  return { id: user.id, email };
}
