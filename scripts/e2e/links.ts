// Loaded into the app under test (`server.ts`), so opening a link never leaves this computer. Every other name is
// unknown. The address check stays as it is: it sees a public address, and only then does the request come here.
import { Resolver } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { crc32, deflateSync } from "node:zlib";

const isOurs = (host: string) => host.endsWith(".links.example");

Resolver.prototype.resolve4 = (async (host: string) => {
  if (isOurs(host)) return ["93.184.216.34"];
  throw new Error("There is no internet in the tests");
}) as typeof Resolver.prototype.resolve4;
Resolver.prototype.resolve6 = (async () => []) as unknown as typeof Resolver.prototype.resolve6;

/** A real picture, because the browser has to draw it. */
function picture(width: number, height: number) {
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const row = Buffer.from([0, ...Array.from({ length: width }, (_, x) => [90, 120 + (x * 100) / width, 160]).flat()]);
  const rows = deflateSync(Buffer.concat(Array(height).fill(row)));
  const start = Buffer.from("89504e470d0a1a0a", "hex");
  return Buffer.concat([start, chunk("IHDR", header), chunk("IDAT", rows), chunk("IEND", Buffer.alloc(0))]);
}

const page = (title: string, image: string) =>
  `<title>${title}</title><meta property="og:site_name" content="Riverside Races"><meta property="og:image" content="${image}">
  <meta property="og:description" content="A flat, fast loop along the river and back through the park, with water every 5 km and the best cheering spots marked.">`;
const web: Record<string, () => string | Buffer> = {
  "/race": () => page("Riverside Half Marathon: the course, the start times and how to get there", "/wide.png"),
  "/club": () => page("Lockside Runners", "/logo.png"),
  "/plain": () => "<title>Only a title</title>",
  "/broken": () => page("Its image is broken", "/broken.png"),
  "/wide.png": () => picture(1200, 630),
  "/logo.png": () => picture(200, 200),
  // The right start, and nothing a browser can draw.
  "/broken.png": () => Buffer.concat([picture(1200, 630).subarray(0, 60), Buffer.alloc(500)]),
};

const site = http.createServer(({ url }, response) => {
  const found = web[url!]?.();
  response.writeHead(found ? 200 : 404, { "content-type": typeof found === "string" ? "text/html" : "image/png" });
  response.end(found);
});
site.listen(0, "127.0.0.1").unref();

const real = https.request;
https.request = ((url: URL, options: https.RequestOptions, ...rest: []) => {
  if (!(url instanceof URL) || !isOurs(url.hostname)) return real(url, options, ...rest);
  const { port } = site.address() as { port: number };
  return http.request({
    port,
    host: "127.0.0.1",
    path: url.pathname,
    headers: options.headers,
    signal: options.signal,
  });
}) as typeof https.request;
syncBuiltinESMExports();
