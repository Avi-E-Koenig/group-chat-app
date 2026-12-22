import type pg from "pg";
import type { createAuth } from "../auth/create.ts";
import { seedClub } from "./seed.ts";

export const DEMO_ACCOUNTS = [
  { name: "Avery Demo", email: "avery@usuals.example" },
  { name: "Billie Demo", email: "billie@usuals.example" },
];

/** Two accounts that can sign in, both in the sample club. Existing ones keep their password. */
export async function seedDemo(
  owner: pg.Client | pg.PoolClient,
  auth: ReturnType<typeof createAuth>,
  password: string,
): Promise<void> {
  for (const account of DEMO_ACCOUNTS) {
    const { rowCount } = await owner.query(`SELECT FROM auth."user" WHERE email = $1`, [account.email]);
    if (!rowCount) await auth.api.signUpEmail({ body: { ...account, password } });
  }
  const { rows } = await owner.query(`SELECT id FROM auth."user" WHERE email = ANY($1)`, [
    DEMO_ACCOUNTS.map(({ email }) => email),
  ]);
  await seedClub(
    owner,
    rows.map(({ id }) => id),
  );
}
