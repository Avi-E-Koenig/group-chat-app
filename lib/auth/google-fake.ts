import { createHash } from "node:crypto";

/** Tests only: what Google says about someone. */
export type GoogleClaims = {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  hd?: string;
};

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The way back from Google's page, for this person. The code carries everything, so the fake remembers nothing. */
export function backFromGoogle(authorizeUrl: string, claims: GoogleClaims): string {
  const asked = new URL(authorizeUrl).searchParams;
  const code = encode({ claims, challenge: asked.get("code_challenge") });
  return `${asked.get("redirect_uri")}?${new URLSearchParams({ code, state: asked.get("state")! })}`;
}

/** Stands in for `fetch`. Answers the token request as Google does, and lets everything else through. */
export const withFakeGoogle =
  (real: typeof fetch): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    if (request.url !== TOKEN_ENDPOINT) return real(input, init);
    const form = new URLSearchParams(await request.text());
    const { claims, challenge } = JSON.parse(Buffer.from(form.get("code")!, "base64url").toString());
    const verifier = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
    if (verifier !== challenge) return Response.json({ error: "invalid_grant" }, { status: 400 });
    return Response.json({
      access_token: "google-access",
      refresh_token: "google-refresh",
      id_token: `${encode({ alg: "none" })}.${encode(claims)}.`,
      expires_in: 3600,
      scope: "openid email profile",
      token_type: "Bearer",
    });
  };
