/** The card of a message's first link. Its image is asked for by `id`. */
export type LinkPreview = {
  id: string;
  title: string;
  description: string | null;
  siteName: string | null;
  image: { width: number; height: number } | null;
};

export type LinkPart = { text: string; url?: string };

// "<" and ">" end a link, so one never swallows the mention token behind it. So do characters that turn the reading
// direction around: with them a link could look like another one.
const LINK = /\bhttps?:\/\/[^\s<>"\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gi;
const TRAILING = /[.,;:!?'*_~…’”]/;
const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Leaves out the punctuation of the sentence around it, but keeps a bracket that was opened inside the link. */
function trimLink(found: string): string {
  const surplus = new Map<string, number>();
  for (const [close, open] of Object.entries(PAIRS)) {
    surplus.set(close, found.split(close).length - found.split(open).length);
  }
  let end = found.length;
  for (; end > 0; end--) {
    const last = found[end - 1]!;
    const extra = surplus.get(last) ?? 0;
    if (extra > 0) surplus.set(last, extra - 1);
    else if (!TRAILING.test(last)) break;
  }
  return found.slice(0, end);
}

/** Splits text into plain parts and links. What becomes an anchor and what gets a preview are both decided here. */
export function splitLinks(text: string): LinkPart[] {
  const parts: LinkPart[] = [];
  let done = 0;
  for (const { 0: found, index } of text.matchAll(LINK)) {
    const link = trimLink(found);
    const url = URL.parse(link);
    // With a name before an "@" it looks like a link to somewhere else.
    if (!url || url.username || url.password) continue;
    if (index > done) parts.push({ text: text.slice(done, index) });
    parts.push({ text: link, url: url.href });
    done = index + link.length;
  }
  if (done < text.length) parts.push({ text: text.slice(done) });
  return parts;
}

/** A name with a final dot is the same host. */
export const hostOf = (url: URL) => url.hostname.replace(/\.$/, "");

/**
 * The address to preview: the first link, without its "#" part, which no server ever sees. Null when there is none,
 * or when it leads to one of our own hosts.
 */
export function firstLink(body: string, ownHosts: readonly string[]): string | null {
  const first = splitLinks(body).find((part) => part.url);
  if (!first?.url) return null;
  const url = new URL(first.url);
  url.hash = "";
  return ownHosts.includes(hostOf(url)) ? null : url.href;
}
