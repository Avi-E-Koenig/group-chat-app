// Proves on the real pooler that one request's user never reaches another (ADR 0008).
// Usage: APP_DATABASE_URL=… pnpm db:check
import { sql } from "drizzle-orm";
import { connect } from "../../lib/db/client.ts";
import { runAs } from "../../lib/db/with-user.ts";

const url = process.env.APP_DATABASE_URL;
if (!url) throw new Error("Set APP_DATABASE_URL");
const { db, close } = connect(url);
const ask = sql`select access.me() as me, current_user as role`;
type Answer = { rows: { me: string | null; role: string }[] };

let wrong = 0;
await Promise.all(
  Array.from({ length: 300 }, async (_, i) => {
    const user = i % 3 ? `u${i}` : null;
    const answer = (await (user ? runAs(db, user, (tx) => tx.execute(ask)) : db.execute(ask))) as unknown as Answer;
    const { me, role } = answer.rows[0]!;
    if (me !== user || role !== "usuals_app") wrong++;
  }),
);
await close();
if (wrong > 0) throw new Error(`${wrong} of 300 requests saw the wrong user`);
console.log("300 of 300 requests saw only their own user");
