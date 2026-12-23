import { and, eq, gt, ne, notInArray, sql } from "drizzle-orm";
import { generateId } from "better-auth";
import type { Database } from "../db/client.ts";
import { isFull } from "./room.ts";
import { account, session, user, verification } from "./schema.ts";

/**
 * Whose password a link sets. The address comes first and is closed by a quote and a comma, so all of one person's
 * links can be found by how they start. The name is there when the link creates the account.
 */
const startOf = (address: string) => `[${JSON.stringify(address)},`;
export const writeLink = (address: string, name: string | null) => `${startOf(address)}${JSON.stringify(name)}]`;
const readLink = (value: string) => JSON.parse(value) as [address: string, name: string | null];

/** The ways to sign in that survive choosing a password. */
export const STAYS = ["credential", "google"];

type Chosen = "done" | "bad-link" | "sign-up-closed";

/**
 * Uses up a link and sets the password, with everything that belongs to it: all of it or nothing. The account is
 * made if the link is for signing up, the address counts as confirmed, and all sessions and other links end. So does
 * signing in with GitHub or Discord: they go on calling an address confirmed after it has passed to someone else, and the
 * former owner would keep a way in. Google stays, because we only take addresses it runs itself (`providers.ts`).
 */
export function choosePassword(
  db: Database,
  link: { id: string; value: string },
  { hash, signUpOpen }: { hash: string; signUpOpen: boolean },
): Promise<Chosen> {
  const [address, name] = readLink(link.value);
  return db.transaction(async (tx) => {
    // One at a time per address, before anything else is locked: two links of one person could wait for each other.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`choose-password:${address}`}, 0))`);
    const used = and(eq(verification.id, link.id), gt(verification.expiresAt, sql`now()`));
    if ((await tx.delete(verification).where(used).returning({ id: verification.id })).length === 0) return "bad-link";

    // A sign-in needs this row for its new session. So it either comes first, and its session goes with the others,
    // or it waits until this is done, and then finds that its password no longer works (`create.ts`).
    const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, address)).for("update");
    // A sign-up link never changes an account that has been made since.
    if (existing ? name !== null : name === null) return "bad-link";
    if (!existing && (!signUpOpen || (await isFull(tx)))) return "sign-up-closed";

    let userId = existing?.id;
    const now = new Date();
    if (userId) {
      await tx.delete(session).where(eq(session.userId, userId));
      await tx.delete(account).where(and(eq(account.userId, userId), notInArray(account.providerId, STAYS)));
      await tx.update(user).set({ emailVerified: true, updatedAt: now }).where(eq(user.id, userId));
    } else {
      const values = { id: generateId(), name: name!, email: address, emailVerified: true };
      [{ id: userId }] = (await tx.insert(user).values(values).returning({ id: user.id })) as [{ id: string }];
    }
    const credential = and(eq(account.userId, userId), eq(account.providerId, "credential"));
    const changed = await tx
      .update(account)
      .set({ password: hash, updatedAt: now })
      .where(credential)
      .returning({ id: account.id });
    if (changed.length === 0) {
      const own = { userId, providerId: "credential", accountId: userId, password: hash, updatedAt: now };
      await tx.insert(account).values({ id: generateId(), ...own });
    }
    await tx
      .delete(verification)
      .where(and(ne(verification.id, link.id), sql`starts_with(${verification.value}, ${startOf(address)})`));
    return "done";
  });
}
