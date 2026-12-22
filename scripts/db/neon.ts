/** Neon's management API, limited to this project by its key. */
const { NEON_API_KEY: key, NEON_PROJECT_ID: project } = process.env;

export type Branch = { id: string; name: string; default: boolean; init_source?: string };

const OWNER = "neondb_owner";
/** The database on every preview branch. */
const DATABASE = "preview";

async function neon<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  if (!key || !project) throw new Error("Set NEON_API_KEY and NEON_PROJECT_ID");
  for (let tries = 0; ; tries++) {
    const response = await fetch(`https://console.neon.tech/api/v2/projects/${project}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.ok) return response.json() as Promise<T>;
    // The project is busy with another change, so this one was not started.
    if (response.status !== 423 || tries === 10) {
      throw new Error(`Neon ${method} ${path.split("?")[0]}: ${response.status} ${await response.text()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

export const listBranches = async () => (await neon<{ branches: Branch[] }>("/branches?limit=100")).branches;

export async function createBranch(name: string, parentId: string, { schemaOnly = false } = {}): Promise<Branch> {
  const { branch } = await neon<{ branch: Branch }>("/branches", "POST", {
    branch: { name, parent_id: parentId, ...(schemaOnly && { init_source: "schema-only" }) },
    endpoints: [{ type: "read_write" }],
  });
  return branch;
}

export async function deleteBranch(branch: Branch): Promise<void> {
  if (branch.default || !/^pr-\d+$/.test(branch.name)) throw new Error(`Refusing to delete "${branch.name}"`);
  await neon(`/branches/${branch.id}`, "DELETE");
}

/** Where to reach a preview branch. The owner connects directly, the app through the pooler. */
export async function addresses(branch: Branch, passwords: { app: string; auth: string }) {
  const address = async (pooled: boolean) => {
    const query = new URLSearchParams({
      branch_id: branch.id,
      database_name: "neondb",
      role_name: OWNER,
      pooled: String(pooled),
    });
    return new URL((await neon<{ uri: string }>(`/connection_uri?${query}`)).uri);
  };
  const [direct, pooled] = await Promise.all([address(false), address(true)]);
  const at = (url: URL, parts: Partial<URL>) => Object.assign(new URL(url), parts).href;
  return {
    /** The branch's first database. Only for creating ours. */
    admin: direct.href,
    database: DATABASE,
    owner: at(direct, { pathname: DATABASE }),
    app: at(pooled, { pathname: DATABASE, username: "usuals_app", password: passwords.app }),
    auth: at(pooled, { pathname: DATABASE, username: "usuals_auth", password: passwords.auth }),
  };
}
