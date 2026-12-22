import type pg from "pg";
import type { createAuth } from "../auth/create.ts";
import { seedClub } from "./seed.ts";

export const DEMO_ACCOUNTS = [
  { name: "Avery Demo", email: "avery@usuals.example" },
  { name: "Billie Demo", email: "billie@usuals.example" },
  // Signs in after each deploy. Its own account, because signing out disturbs whoever else is using it.
  { name: "Smoke Test", email: "smoke@avi-koenig.dev" },
];

/** Accounts that can sign in, all in the sample club. Existing ones keep their password. */
export async function seedDemo(
  owner: pg.Client | pg.PoolClient,
  auth: ReturnType<typeof createAuth>,
  password: string,
): Promise<void> {
  for (const account of DEMO_ACCOUNTS) {
    const { rowCount } = await owner.query(`SELECT FROM auth."user" WHERE email = $1`, [account.email]);
    if (!rowCount) await auth.api.signUpEmail({ body: { ...account, password } });
  }
  // They have no mailbox to confirm.
  await owner.query(`UPDATE auth."user" SET email_verified = true WHERE email = ANY($1)`, [
    DEMO_ACCOUNTS.map(({ email }) => email),
  ]);
  const { rows } = await owner.query(`SELECT id FROM auth."user" WHERE email = ANY($1) ORDER BY email`, [
    DEMO_ACCOUNTS.map(({ email }) => email),
  ]);
  await seedClub(
    owner,
    rows.map(({ id }) => id),
  );
}
