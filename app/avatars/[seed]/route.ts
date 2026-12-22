import { createAvatar } from "@dicebear/core";
import * as notionists from "@dicebear/notionists";

/** Drawn here, because the library is 400 KB and dicebear.com would learn who is in which club. */
export async function GET(_request: Request, { params }: RouteContext<"/avatars/[seed]">) {
  const { seed } = await params;
  if (!/^[\w-]{1,64}$/.test(seed)) return new Response(null, { status: 404 });
  const avatar = createAvatar(notionists, { seed, backgroundColor: ["cfe0e8", "d9e6dc", "ead7cf", "f3e7b8"] });
  return new Response(avatar.toString(), {
    headers: {
      "content-type": "image/svg+xml",
      "cache-control": "public, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
