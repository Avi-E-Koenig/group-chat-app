// The logic behind the one required check, `all-checks`. A skipped job passes only if the classifier said to skip it.
// Usage: NEEDS='<toJSON(needs)>' node scripts/ci/gate.mjs
import { pathToFileURL } from "node:url";

/**
 * @param {Record<string, { result: string, outputs?: Record<string, string> }>} needs
 * @returns {string[]} problems; empty means the gate passes
 */
export function findProblems(needs) {
  const { changes, ...jobs } = needs;
  if (changes?.result !== "success") return [`changes: ${changes?.result ?? "missing"}`];

  return Object.entries(jobs).flatMap(([job, { result }]) => {
    const needed = changes.outputs?.[job];
    if (needed === "true") return result === "success" ? [] : [`${job}: needed, but ${result}`];
    if (needed === "false") return result === "skipped" ? [] : [`${job}: should be skipped, but ${result}`];
    return [`${job}: the classifier gave no answer`];
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = findProblems(JSON.parse(process.env.NEEDS ?? "{}"));
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("all-checks: every needed job passed");
}
