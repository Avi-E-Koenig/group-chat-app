import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestDb, fillMonth, type TestDb } from "../db/testing.ts";
import { limitsAt } from "../domain/live-limit.ts";
import type { Email } from "./emails.ts";
import { warnOwner } from "./warning.ts";

let db: TestDb;
const sent: Email[] = [];
const send = async (email: Email) => void sent.push(email);
const warn = (how = send) => warnOwner(db.auth, how, "owner@example.com");
const { warn: enough, signUps, live } = limitsAt(new Date());

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(() => db.drop());
beforeEach(async () => {
  sent.length = 0;
  await db.owner.query("TRUNCATE auth.limit_warning");
});

it("tells the owner once, from the number on", async () => {
  await fillMonth(db.owner, enough - 1);
  await warn();
  expect(sent).toEqual([]);

  await fillMonth(db.owner, enough);
  await Promise.all([warn(), warn(), warn()]);
  await warn();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: "owner@example.com", subject: `Usuals: ${enough} people this month` });
  expect(sent[0]!.text).toContain(`From ${signUps}, nobody can sign up`);
  expect(sent[0]!.text).toContain(`From ${live}, newcomers`);
});

it("tells the owner again in another month", async () => {
  await fillMonth(db.owner, enough);
  await warn();
  await db.owner.query("UPDATE auth.limit_warning SET month = month - interval '1 month'");
  await warn();
  expect(sent).toHaveLength(2);
});

it("tries again after an email that failed", async () => {
  await fillMonth(db.owner, enough);
  await expect(warn(() => Promise.reject(new Error("no mail server")))).rejects.toThrow("no mail server");
  await warn();
  expect(sent).toHaveLength(1);
});
