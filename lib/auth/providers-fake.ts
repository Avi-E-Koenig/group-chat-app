import { createHash } from "node:crypto";
import type { Provider } from "./rules.ts";

/** Tests only: what Google or Discord says about someone. */
export type Claims = Record<string, unknown> & { email?: string | null };

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString());

/** What each of them calls the same things. */
export const claimsFor = (provider: Provider, { id, name, email }: { id: string; name: string; email: string }) =>
  provider === "google"
    ? { sub: id, name, email, email_verified: true, hd: "example.com", picture: "https://picture.example/1" }
    : { id, global_name: name, username: "a_username", email, verified: true, avatar: null, discriminator: "0" };

/** The way back from their page, for this person. The code carries everything, so the fake remembers nothing. */
export function backFrom(authorizeUrl: string, claims: Claims): string {
  const asked = new URL(authorizeUrl).searchParams;
  const code = encode({ claims, challenge: asked.get("code_challenge") });
  return `${asked.get("redirect_uri")}?${new URLSearchParams({ code, state: asked.get("state")! })}`;
}

const TOKENS = { refresh_token: "their-refresh", expires_in: 3600, scope: "email", token_type: "Bearer" };

/** Stands in for `fetch`. Answers as Google and Discord do, and lets everything else through. */
export const withFakeProviders =
  (real: typeof fetch): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    if (decodeURIComponent(request.url) === "https://discord.com/api/users/@me") {
      return Response.json(decode(request.headers.get("authorization")!.replace("Bearer ", "")));
    }
    const google = request.url === "https://oauth2.googleapis.com/token";
    if (!google && request.url !== "https://discord.com/api/oauth2/token") return real(input, init);
    const form = new URLSearchParams(await request.text());
    const { claims, challenge } = decode(form.get("code")!);
    if (!google) return Response.json({ ...TOKENS, access_token: encode(claims) });
    const verifier = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
    if (verifier !== challenge) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const idToken = `${encode({ alg: "none" })}.${encode(claims)}.`;
    return Response.json({ ...TOKENS, access_token: "their-access", id_token: idToken });
  };
