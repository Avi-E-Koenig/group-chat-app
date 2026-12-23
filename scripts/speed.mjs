// Checks how fast a running site is: Lighthouse on the landing page and as a guest, and sending in a long channel.
// Usage: node scripts/speed.mjs <base URL>. Exits with 1 when a target isn't met. Takes about a minute, and
// nothing it does reaches the site: a guest's messages stay in the browser.
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";

const LIGHTHOUSE = "lighthouse@13.8.0";
const SCORES = { performance: 85, accessibility: 90, "best-practices": 90 };
/** Only the landing page has a target for its largest paint. */
const PAGES = [{ path: "/", maxLcpMs: 2500 }, { path: "/guest" }];
const LONG = { messages: 500, slowdown: 4, sends: 10 };
const MAX_SEND_MS = 200;

const run = promisify(execFile);

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}

async function lighthouse(url, preset) {
  const folder = await mkdtemp(join(tmpdir(), "usuals-speed-"));
  const file = join(folder, "report.json");
  // Ours, because the one Lighthouse starts by itself doesn't open under WSL. A new one each time, with nothing cached.
  const port = await freePort();
  const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
  try {
    const args = ["dlx", LIGHTHOUSE, url, "--output=json", `--output-path=${file}`, "--quiet"];
    args.push(`--port=${port}`, `--only-categories=${Object.keys(SCORES).join()}`);
    if (preset === "desktop") args.push("--preset=desktop");
    await run("pnpm", args);
    const { categories, audits } = JSON.parse(await readFile(file, "utf8"));
    const scores = Object.keys(SCORES).map((name) => Math.round(categories[name].score * 100));
    return { scores, lcpMs: audits["largest-contentful-paint"].numericValue };
  } finally {
    await browser.close();
    await rm(folder, { recursive: true, force: true });
  }
}

/** The guest data with older messages in front of the first channel's, made from the ones it has. Only this tab sees it. */
function lengthen(data, count) {
  const rows = data.messages[data.startChannelId];
  const own = rows.filter(({ parentId }) => !parentId);
  const added = Math.max(0, count - own.length);
  const first = Date.parse(rows[0].createdAt);
  const older = Array.from({ length: added }, (_, index) => {
    const { authorId, body, reactions } = own[index % own.length];
    const createdAt = new Date(first - (added - index) * 7 * 60_000).toISOString();
    return {
      id: `long-${index}`,
      seq: index + 1,
      authorId,
      body,
      createdAt,
      edited: false,
      deleted: false,
      rev: 0,
      reactions,
    };
  });
  data.messages[data.startChannelId] = [...older, ...rows.map((row) => ({ ...row, seq: row.seq + added }))];
  data.read[data.startChannelId] = older.length + rows.length;
  // Nobody else does anything meanwhile.
  data.script = [];
  return data;
}

/** From pressing Enter until the frame with the message in it is drawn, in ms, for each of several messages. */
async function timeSending(browser, base, { messages, slowdown, sends }) {
  const page = await browser.newPage({ viewport: { width: 375, height: 667 } });
  try {
    await page.route("**/api/guest", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: lengthen(await response.json(), messages) });
    });
    await page.goto(new URL("/guest", base).href);
    const articles = page.locator("[data-message]");
    await articles.first().waitFor({ state: "attached" });
    // Going up loads the older ones, a page at a time.
    await page.waitForFunction((count) => {
      const list = document.querySelector("[data-scroller]");
      const isDone = list.querySelectorAll("[data-message]").length >= count;
      list.scrollTop = isDone ? list.scrollHeight : list.scrollTop > 0 ? 0 : 1;
      return isDone;
    }, messages);
    await page.waitForTimeout(500);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
    await page.evaluate(() => {
      window.addEventListener(
        "keydown",
        ({ key, timeStamp }) => {
          if (key !== "Enter") return;
          window.drawn = new Promise((resolve) => {
            requestAnimationFrame(function look() {
              const newest = [...document.querySelectorAll("[data-message]")].at(-1);
              if (!newest.textContent.includes(window.expected)) return requestAnimationFrame(look);
              const { port1, port2 } = new MessageChannel();
              // After this frame has been drawn.
              port1.onmessage = () => resolve(performance.now() - timeStamp);
              port2.postMessage(null);
            });
          });
        },
        { capture: true },
      );
    });
    const field = page.getByRole("textbox");
    const times = [];
    for (let index = 0; index < sends; index++) {
      const text = `Speed check ${index + 1}`;
      await field.fill(text);
      await page.evaluate((text) => (window.expected = text), text);
      await page.waitForTimeout(300);
      await field.press("Enter");
      times.push(await page.evaluate(() => window.drawn));
      await articles.filter({ hasText: text }).last().waitFor();
    }
    return times;
  } finally {
    await page.close();
  }
}

const base = process.argv[2];
if (!base || !URL.canParse(base)) {
  console.error("Usage: node scripts/speed.mjs <base URL>");
  process.exit(2);
}

const misses = [];
const rows = [];
// One at a time, or they would slow each other down.
for (const { path, maxLcpMs = Infinity } of PAGES) {
  for (const device of ["mobile", "desktop"]) {
    const { scores, lcpMs } = await lighthouse(new URL(path, base).href, device);
    const names = Object.keys(SCORES);
    rows.push({
      page: path,
      device,
      ...Object.fromEntries(names.map((name, at) => [name, scores[at]])),
      "LCP (s)": +(lcpMs / 1000).toFixed(2),
    });
    for (const [at, name] of names.entries()) {
      if (scores[at] <= SCORES[name])
        misses.push(`${path} on ${device}: ${name} is ${scores[at]}, not over ${SCORES[name]}`);
    }
    if (lcpMs >= maxLcpMs) misses.push(`${path} on ${device}: LCP is ${Math.round(lcpMs)} ms, not under ${maxLcpMs}`);
  }
}
console.table(rows);

const browser = await chromium.launch();
try {
  const times = (await timeSending(browser, base, LONG)).toSorted((a, b) => a - b);
  const worst = times.at(-1);
  console.log(
    `Sending with ${LONG.messages} messages on the page, CPU slowed ${LONG.slowdown} times: ${Math.round(times[times.length >> 1])} ms until it shows, ${Math.round(worst)} ms at worst`,
  );
  if (worst >= MAX_SEND_MS) misses.push(`Sending took ${Math.round(worst)} ms at worst, not under ${MAX_SEND_MS}`);
} finally {
  await browser.close();
}

for (const miss of misses) console.error(`Missed: ${miss}`);
if (misses.length > 0) process.exitCode = 1;
