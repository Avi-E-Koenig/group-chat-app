// Gives a pull request's preview its own database, copied from the preview one, and takes it away again.
// It runs from `main` with the keys to everything, so it takes only SQL files from the pull request, never code.
// Usage: PR=… GIT_BRANCH=… GIT_SHA=… MIGRATIONS=<folder> node scripts/deploy/pr-preview.ts up
//        PR=… GIT_BRANCH=… node scripts/deploy/pr-preview.ts down
// Both also need NEON_API_KEY, NEON_PROJECT_ID, VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID, and `up` needs
// APP_DB_PASSWORD, AUTH_DB_PASSWORD and GITHUB_REPOSITORY_ID.
import { migrate } from "../../lib/db/migrate.ts";
import { addresses, createBranch, deleteBranch, listBranches } from "../db/neon.ts";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

const name = `pr-${Number(need("PR"))}`;
const gitBranch = need("GIT_BRANCH");
const project = need("VERCEL_PROJECT_ID");
const KEYS = ["APP_DATABASE_URL", "AUTH_DATABASE_URL"];

type Variable = { id: string; key: string; gitBranch?: string };

async function vercel<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const url = new URL(path, "https://api.vercel.com");
  url.searchParams.set("teamId", need("VERCEL_ORG_ID"));
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${need("VERCEL_TOKEN")}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const { error } = (await response.json()) as { error?: { code?: string; message?: string } };
    throw new Error(`Vercel ${method} ${url.pathname}: ${response.status} ${error?.code} ${error?.message}`);
  }
  return response.json() as Promise<T>;
}

async function ownVariables(): Promise<Variable[]> {
  const { envs } = await vercel<{ envs: Variable[] }>(`/v10/projects/${project}/env`);
  return envs.filter((variable) => variable.gitBranch === gitBranch && KEYS.includes(variable.key));
}

async function up() {
  const passwords = { app: need("APP_DB_PASSWORD"), auth: need("AUTH_DB_PASSWORD") };
  const branches = await listBranches();
  const source = branches.find((branch) => branch.name === "preview");
  if (!source) throw new Error('No "preview" branch: run `pnpm db:preview` first');
  const branch = branches.find((branch) => branch.name === name) ?? (await createBranch(name, source.id));
  const urls = await addresses(branch, passwords);
  await migrate(urls.owner, passwords, need("MIGRATIONS"));

  if ((await ownVariables()).length < KEYS.length) {
    const variable = { type: "sensitive", target: ["preview"], gitBranch };
    await vercel(`/v10/projects/${project}/env?upsert=true`, "POST", [
      { ...variable, key: "APP_DATABASE_URL", value: urls.app },
      { ...variable, key: "AUTH_DATABASE_URL", value: urls.auth },
    ]);
    // The preview Vercel started by itself doesn't have the new addresses. Later ones will.
    const { url } = await vercel<{ url: string }>("/v13/deployments?forceNew=1", "POST", {
      name: "usuals",
      project,
      gitSource: { type: "github", repoId: need("GITHUB_REPOSITORY_ID"), ref: gitBranch, sha: need("GIT_SHA") },
    });
    console.log(`Preview: https://${url}`);
  }
  console.log(`${name} has its own database`);
}

async function down() {
  for (const { id } of await ownVariables()) await vercel(`/v9/projects/${project}/env/${id}`, "DELETE");
  const branch = (await listBranches()).find((branch) => branch.name === name);
  if (branch) await deleteBranch(branch);
  console.log(`${name}: ${branch ? "database removed" : "nothing to remove"}`);
}

const command = process.argv[2];
if (command === "up") await up();
else if (command === "down") await down();
else throw new Error("Say up or down");
