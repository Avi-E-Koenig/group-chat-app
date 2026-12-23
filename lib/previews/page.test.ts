import { expect, it } from "vitest";
import { cleanText, readPage } from "./page.ts";

const BASE = new URL("https://a.example/blog/post");

async function* inPieces(bytes: Uint8Array, size: number) {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}
const read = (html: string | Uint8Array, contentType = "text/html", size = 16_384) =>
  readPage(inPieces(Buffer.from(html as string), size), contentType, BASE);

it("reads what the page says about itself, however it is cut up", async () => {
  const html = `<!doctype html><html><head><title>Plain title</title>
    <meta property="og:title" content="Tom &amp; Jerry&#39;s run &#x1F3C3;"><meta property="og:title" content="Second">
    <meta name="description" content="Plain"><meta content="About
      it" property="OG:Description"><meta property="og:site_name" content="Runs">
    <meta property="og:image" content="../img/a.png?x=1&amp;y=2"><meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="-5"></head><body><meta property="og:url" content="x"></body></html>`;
  for (const size of [1, 7, 16_384]) {
    expect(await read(html, "text/html", size)).toEqual({
      title: "Tom & Jerry's run 🏃",
      description: "About it",
      siteName: "Runs",
      image: { url: new URL("https://a.example/img/a.png?x=1&y=2"), width: 1200, height: null },
    });
  }
});

it("falls back to the title and description every page has", async () => {
  const page = await read(`<title> The &lt;b&gt;
    race </title><meta name=description content='Ten km'><svg><title>Icon</title></svg>`);
  expect(page).toEqual({ title: "The <b> race", description: "Ten km", siteName: null, image: null });
});

it("isn't fooled by comments, scripts or what people wrote in the body", async () => {
  const page = await read(`<!-- <title>No</title> --><script>"<title>No</title>"</script>
    <body><title>No</title><meta property="og:title" content="No">`);
  expect(page.title).toBeNull();
});

it.each(["</head>", "<p>Hello", "<div>", "<noscript><img src=x></noscript></head>"])(
  "takes nothing after %s, when the page leaves out its body tag",
  async (end) => {
    const page = await read(
      `<head><title>Real</title>${end}<meta property="og:title" content="Fake"><title>Fake</title>`,
    );
    expect(page.title).toBe("Real");
  },
);

it("reads on after a noscript or template in the head", async () => {
  const page = await read(`<noscript><img src=x><meta property="og:title" content="No"></noscript>
    <template><p>No</p></template><title>Real</title>`);
  expect(page.title).toBe("Real");
});

it("keeps only an https image", async () => {
  const image = async (html: string) => (await read(html)).image?.url.href;
  expect(await image(`<meta property="og:image" content="http://a.example/a.png">`)).toBeUndefined();
  expect(await image(`<meta property="og:image" content="data:image/png;base64,AA">`)).toBeUndefined();
  expect(await image(`<meta property="og:image" content="https://[bad">`)).toBeUndefined();
  expect(
    await image(
      `<meta property="og:image" content="http://a.example/a"><meta property="og:image:secure_url" content="//b.example/b">`,
    ),
  ).toBe("https://b.example/b");
});

it.each([
  ["the header", Buffer.from("<title>caf\xe9</title>", "latin1"), "text/html; charset=ISO-8859-1", "café"],
  [
    "a meta tag",
    Buffer.from("<meta charset=windows-1252><title>\x93caf\xe9\x94</title>", "latin1"),
    "text/html",
    "“café”",
  ],
  [
    "an old meta tag",
    Buffer.concat([
      Buffer.from(`<meta http-equiv=content-type content="text/html; charset=shift_jis"><title>`),
      Buffer.from([0x93, 0xfa, 0x96, 0x7b]),
    ]),
    "text/html",
    "日本",
  ],
  ["the byte order mark", Buffer.from("\ufeff<title>café</title>", "utf16le"), "text/html; charset=latin1", "café"],
  ["nothing, as UTF-8", Buffer.from("<title>café</title>"), "text/html", "café"],
  ["an unknown name, as UTF-8", Buffer.from("<title>café</title>"), "text/html; charset=klingon", "café"],
])("takes the character set from %s", async (_name, bytes, contentType, title) => {
  expect((await read(bytes, contentType)).title).toBe(title);
  expect((await read(bytes, contentType, 1)).title).toBe(title);
});

it("cuts text and frees it of characters that don't show", () => {
  expect(cleanText("a\u0000b\u0007\n\t c\u202egpj.exe\u2066\ufeff", 100)).toBe("a b cgpj.exe");
  expect(cleanText("🏃".repeat(10), 4)).toBe("🏃🏃🏃…");
  expect(cleanText("\ud83c x", 10)).toBe("\ufffd x");
  expect(cleanText(" \u0000\u202e ", 10)).toBeNull();
  expect(cleanText("x".repeat(1_000_000), 200)).toHaveLength(200);
});

it.each([
  ["open tags, then closing ones that don't match", "<a>".repeat(120_000) + "</b>".repeat(170_000)],
  ["as many open tags as it takes, then closing ones", "<a>".repeat(1999) + "</b>".repeat(250_000)],
  ["nested forms", "<form><svg>".repeat(95_000)],
  ["one endless tag", "<a " + "b ".repeat(500_000)],
  ["one endless attribute", `<meta content="${"&".repeat(1_000_000)}`],
  ["nothing but <", "<".repeat(1_000_000)],
  ["entities", `<title>${"&amp;".repeat(200_000)}`],
  ["an endless comment", "<!--" + "-".repeat(1_000_000)],
  ["many metas", `<meta property="og:title" content="">`.repeat(28_000)],
])("doesn't hold up the server with %s", async (_name, html) => {
  for (const size of [100, 65_536]) {
    const start = performance.now();
    await read(html, "text/html", size);
    expect(performance.now() - start).toBeLessThan(1500);
  }
});
