import { Parser } from "htmlparser2";

export type Page = {
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** As the page states it: only a hint for the space to reserve. */
  image: { url: URL; width: number | null; height: number | null } | null;
};

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 300;
const MAX_SITE_NAME = 100;
/** Nothing longer is looked at, so cleaning a 1 MB title costs nothing. */
const MAX_RAW = 5000;
/** More than any real head has. The parser searches its open tags for every closing one, so a pile of them is slow. */
const MAX_TAGS = 2000;
/** Browsers look this far for the page's character set too. */
const SNIFF = 1024;

/** Text to show as text: no control characters, and none that turn the reading direction around. */
export function cleanText(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  const text = raw
    .slice(0, MAX_RAW)
    .toWellFormed()
    .replace(/[\p{Cc}\s]+/gu, " ")
    .replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .trim();
  const characters = [...text];
  if (characters.length <= max) return text || null;
  return `${characters
    .slice(0, max - 1)
    .join("")
    .trimEnd()}…`;
}

function decoderFor(start: Buffer, contentType: string): TextDecoder {
  const mark = start.subarray(0, 3).toString("hex");
  const marked =
    mark === "efbbbf" ? "utf-8" : mark.startsWith("fffe") ? "utf-16le" : mark.startsWith("feff") && "utf-16be";
  const header = /;\s*charset\s*=\s*["']?([^\s"';]+)/i.exec(contentType)?.[1];
  const meta = /<meta\s[^>]*?charset\s*=\s*["']?([\w:.-]+)/i.exec(start.toString("latin1", 0, SNIFF))?.[1];
  // A tag that could be read as plain letters isn't in UTF-16, whatever it says.
  for (const label of [marked, header, meta && !/^utf-?16/i.test(meta) && meta]) {
    if (!label) continue;
    try {
      return new TextDecoder(label);
    } catch {
      // Not a character set we know.
    }
  }
  return new TextDecoder();
}

const pixels = (raw: string | undefined) => (raw && /^[1-9]\d{0,4}$/.test(raw.trim()) ? Number(raw) : null);

function imageUrl(raw: string | undefined, base: URL): URL | null {
  const url = raw?.trim() ? URL.parse(raw.trim(), base) : null;
  return url?.protocol === "https:" ? url : null;
}

/** What a head can hold. Anything else starts the body, also when the page never says so. */
const HEAD = new Set(["html", "head", "title", "meta", "link", "script", "style", "base", "noscript", "template"]);

/**
 * Reads the head of a page and stops at its body. What people wrote on the page is there, and it may not choose the
 * card.
 */
export async function readPage(chunks: AsyncIterable<Uint8Array>, contentType: string, base: URL): Promise<Page> {
  const meta = new Map<string, string>();
  let title: string | undefined;
  let inTitle = false;
  let tags = 0;
  let done = false;
  /** In a "noscript" or a template, which browsers don't show and which may hold anything. */
  let hidden = 0;
  const stop = () => {
    done = true;
    parser.pause();
  };

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (done) return;
        if (++tags > MAX_TAGS || (!hidden && !HEAD.has(name))) return stop();
        if (name === "noscript" || name === "template") hidden++;
        if (hidden) return;
        if (name === "title" && title === undefined) {
          inTitle = true;
          title = "";
        } else if (name === "meta") {
          const key = (attributes.property ?? attributes.name)?.trim().toLowerCase();
          const content = attributes.content?.trim();
          if (key && content && !meta.has(key)) meta.set(key, content);
        }
      },
      ontext(text) {
        if (inTitle && title!.length < MAX_RAW) title += text;
      },
      onclosetag(name) {
        if (name === "title") inTitle = false;
        if (hidden && (name === "noscript" || name === "template")) hidden--;
        if (name === "head") stop();
      },
    },
    { decodeEntities: true },
  );

  let start = Buffer.alloc(0);
  let decoder: TextDecoder | undefined;
  for await (const chunk of chunks) {
    if (decoder) parser.write(decoder.decode(chunk, { stream: true }));
    else {
      start = Buffer.concat([start, chunk]);
      if (start.length < SNIFF) continue;
      decoder = decoderFor(start, contentType);
      parser.write(decoder.decode(start, { stream: true }));
    }
    if (done) break;
  }
  if (!decoder) parser.write(decoderFor(start, contentType).decode(start));
  if (!done) parser.end();

  const image =
    imageUrl(meta.get("og:image"), base) ??
    imageUrl(meta.get("og:image:secure_url"), base) ??
    imageUrl(meta.get("og:image:url"), base);
  return {
    title: cleanText(meta.get("og:title"), MAX_TITLE) ?? cleanText(title, MAX_TITLE),
    description: cleanText(meta.get("og:description") ?? meta.get("description"), MAX_DESCRIPTION),
    siteName: cleanText(meta.get("og:site_name"), MAX_SITE_NAME),
    image: image && {
      url: image,
      width: pixels(meta.get("og:image:width")),
      height: pixels(meta.get("og:image:height")),
    },
  };
}
