// Decides which CI jobs a change needs, from the list of changed files.
// Usage: git diff --name-only <base>...<head> | node scripts/ci/classify.mjs   (prints key=true|false lines)
// Anything unrecognized counts as code, so a new kind of file runs too much rather than too little.
import { pathToFileURL } from "node:url";

const DOCS = [/^docs\//, /\.md$/];
// Code that never reaches the running app: static checks cover it.
const NOT_IN_APP = [/^spike\//, /\.test\.(ts|tsx|mjs)$/];
// What the database tests cover, and what they run on.
const DB = [
  /^lib\/(db|auth|realtime|storage)\//,
  /^(drizzle|scripts\/(ci|db)|\.github)\//,
  /^(package\.json|pnpm-lock\.yaml|vitest\.config\.mts|compose\.yaml|\.nvmrc)$/,
];

const matches = (patterns, file) => patterns.some((pattern) => pattern.test(file));

/** @param {string[]} files */
export function classify(files) {
  const code = files.filter((file) => !matches(DOCS, file));
  return {
    static: code.length > 0,
    db: code.some((file) => matches(DB, file)),
    e2e: code.some((file) => !matches(NOT_IN_APP, file)),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const files = input.split("\n").filter(Boolean);
  if (files.length === 0) {
    console.error("classify: no changed files; refusing to skip every job");
    process.exit(1);
  }
  for (const [job, needed] of Object.entries(classify(files))) console.log(`${job}=${needed}`);
}
