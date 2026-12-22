import { sql } from "drizzle-orm";
import type { ProfileDetails } from "../domain/profile.ts";
import type { Tx } from "./client.ts";

/** The user's own name and avatar. Answers whose tabs should look again, which is only theirs, or null. */
export async function editProfile(tx: Tx, { name, avatarSeed }: ProfileDetails): Promise<{ tell: string[] } | null> {
  const { rows } = (await tx.execute(sql`select access.edit_profile(${name}, ${avatarSeed}) as id`)) as {
    rows: { id: string | null }[];
  };
  const id = rows[0]?.id;
  return id ? { tell: [id] } : null;
}
