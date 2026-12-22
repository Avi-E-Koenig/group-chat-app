// Rejects session-level Postgres settings (ADR 0008). On a pooled connection they outlive the request
// and hand one user's rows to the next, so the user may only be set with set_config(…, true).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|sql)$/;
// spike/ holds the deliberate negative control; this script and its test name the forbidden forms.
const IGNORED = [/^spike\//, /^scripts\/ci\/session-settings(\.test)?\.mjs$/];

/** The text between the parenthesis at `open` and its match. */
function argumentsAt(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    if (source[i] === ")" && --depth === 0) return source.slice(open + 1, i);
  }
  return source.slice(open + 1);
}

/** @returns {{ line: number, reason: string }[]} */
export function findSessionSettings(source) {
  const found = [];
  const report = (index, reason) => found.push({ line: source.slice(0, index).split("\n").length, reason });

  for (const match of source.matchAll(/\bset_config\s*\(/gi)) {
    const args = argumentsAt(source, match.index + match[0].length - 1);
    if (!/,\s*true\s*$/i.test(args)) report(match.index, "set_config must end with a literal true");
  }
  for (const match of source.matchAll(/\bSET\s+(SESSION\s+)?app\./gi))
    report(match.index, "SET app.* is session-level");
  for (const match of source.matchAll(/\bSET\s+SESSION\b(?!\s+app\.)/g)) report(match.index, "SET SESSION");
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => CODE.test(file) && !IGNORED.some((pattern) => pattern.test(file)) && existsSync(file));
  let failed = false;
  for (const file of files) {
    for (const { line, reason } of findSessionSettings(readFileSync(file, "utf8"))) {
      console.error(`${file}:${line} ${reason}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`session-settings: ${files.length} files clean`);
}
