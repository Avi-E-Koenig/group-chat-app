import { createHash } from "node:crypto";
import type { Provider } from "./rules.ts";

/** Tests only: what Google, GitHub or Discord says about someone. */
export type Claims = Record<string, unknown> & { email?: string | null };

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString());

/** What each of them calls the same things. */
export const claimsFor = (
  provider: Provider,
  { id, name, email, confirmed = true }: { id: string; name: string; email: string; confirmed?: boolean },
): Claims =>
  ({
    google: {
      sub: id,
      name,
      email,
      email_verified: confirmed,
      hd: "example.com",
      picture: "https://picture.example/1",
    },
    github: {
      id: Number(id),
      login: "a_username",
      name,
      avatar_url: "https://picture.example/1",
      // On their public profile. Their own addresses are asked for separately.
      email: "public@example.com",
      emails: [
        { email: "public@example.com", primary: false, verified: true, visibility: null },
        { email, primary: true, verified: confirmed, visibility: "private" },
      ],
    },
    discord: {
      id,
      global_name: name,
      username: "a_username",
      email,
      verified: confirmed,
      avatar: null,
      discriminator: "0",
    },
  })[provider];

/** The way back from their page, for this person. The code carries everything, so the fake remembers nothing. */
export function backFrom(authorizeUrl: string, claims: Claims): string {
  const asked = new URL(authorizeUrl).searchParams;
  const code = encode({ claims, challenge: asked.get("code_challenge") });
  return `${asked.get("redirect_uri")}?${new URLSearchParams({ code, state: asked.get("state")! })}`;
}

const TOKENS = { refresh_token: "their-refresh", expires_in: 3600, scope: "email", token_type: "Bearer" };

/** Stands in for `fetch`. Answers as Google, GitHub and Discord do, and lets everything else through. */
export const withFakeProviders =
  (real: typeof fetch): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    if (decodeURIComponent(request.url) === "https://discord.com/api/users/@me") {
      return Response.json(decode(request.headers.get("authorization")!.replace("Bearer ", "")));
    }
    if (request.url === "https://api.github.com/user" || request.url === "https://api.github.com/user/emails") {
      const { emails, ...person } = decode(request.headers.get("authorization")!.replace("Bearer ", ""));
      return Response.json(request.url.endsWith("/emails") ? emails : person);
    }
    const google = request.url === "https://oauth2.googleapis.com/token";
    const github = request.url === "https://github.com/login/oauth/access_token";
    if (!google && !github && request.url !== "https://discord.com/api/oauth2/token") return real(input, init);
    const form = new URLSearchParams(await request.text());
    const { claims, challenge } = decode(form.get("code")!);
    if (google || github) {
      const verifier = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
      if (verifier !== challenge) return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    if (!google) return Response.json({ ...TOKENS, access_token: encode(claims) });
    const idToken = `${encode({ alg: "none" })}.${encode(claims)}.`;
    return Response.json({ ...TOKENS, access_token: "their-access", id_token: idToken });
  };
