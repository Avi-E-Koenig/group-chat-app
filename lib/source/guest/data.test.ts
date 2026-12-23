import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { readImageFile } from "../../domain/image-file.ts";
import { samplePhoto } from "./backend.ts";
import { expect, it, vi } from "vitest";
import clubsFile from "@/data/sample-clubs.json";

vi.mock("server-only", () => ({}));
const { guestData, pickEvent } = await import("./data.ts");
const { parseBody } = await import("../../domain/body.ts");

const data = guestData();
const wire = JSON.stringify(data);
const allMessages = Object.values(data.messages).flat();
const people = new Map(data.people.map((person) => [person.id, person]));

it("sends a private channel the guest isn't in as an id and nothing else", () => {
  const film = data.clubs.find(({ id }) => id === "club_film")!;
  expect(film.channels.filter(({ name }) => name === undefined)).toEqual([{ id: "ch_film_private", isPrivate: true }]);
});

it("holds nothing that was said in that channel", () => {
  const hidden = clubsFile.messages.filter((m) => "channelId" in m && m.channelId === "ch_film_private");
  expect(hidden.length).toBeGreaterThan(0);
  const ids = new Set(allMessages.map(({ id }) => id));
  const bodies = new Set(allMessages.map(({ body }) => body));
  expect(hidden.filter(({ id, body }) => ids.has(id) || bodies.has(body))).toEqual([]);
  // Its topic, and the message only its members have seen.
  expect(/Booking and money|Christmas screening/.test(wire)).toBe(false);
});

it("holds no agents, and nothing said by or to them", () => {
  expect(/agent_/.test(wire)).toBe(false);
});

it("has the guest's direct messages with people, with something said in each", () => {
  const direct = data.clubs.flatMap(({ directMessages }) => directMessages);
  expect(direct.map(({ personId }) => people.get(personId!)!.name.split(" ")[0])).toEqual([
    "Fran",
    "Dele",
    "Kofi",
    "Hannah",
    "Nadia",
  ]);
  for (const { id } of direct) {
    expect(data.messages[id]!.length).toBeGreaterThan(0);
    expect(data.read[id]).toBeLessThanOrEqual(data.messages[id]!.length);
  }
});

it("has all the replies, each after the message it answers and in the same channel", () => {
  const replies = clubsFile.messages.filter((m) => "parentId" in m && m.parentId);
  expect(replies).toHaveLength(29);
  const sent = Object.values(data.messages).flatMap((rows) => rows.filter(({ parentId }) => parentId));
  expect(sent.map(({ id }) => id).toSorted()).toEqual(replies.map(({ id }) => id).toSorted());
  for (const rows of Object.values(data.messages)) {
    for (const { parentId, seq } of rows.filter(({ parentId }) => parentId)) {
      const parent = rows.find(({ id }) => id === parentId);
      expect(parent?.seq).toBeLessThan(seq);
      expect(parent?.parentId).toBeUndefined();
    }
  }
});

it("has the card of the sample's link, with an image from this site and nothing that says where it was from", () => {
  const cards = Object.values(data.messages).flatMap((rows) =>
    rows.flatMap(({ preview }) => (preview ? [preview] : [])),
  );
  expect(cards).toEqual([
    {
      id: "m_0172",
      title: "Course map | Riverside Half Marathon",
      description: expect.stringContaining("water stations"),
      siteName: "Riverside Half",
      image: { width: 1200, height: 630 },
    },
  ]);
  for (const { id } of cards) expect(existsSync(`public/previews/${id}.jpg`), id).toBe(true);
  expect(wire).not.toContain("images.unsplash.com");
});

it("numbers each channel's messages without gaps, in time order", () => {
  for (const rows of Object.values(data.messages)) {
    expect(rows.map(({ seq }) => seq)).toEqual(rows.map((_, index) => index + 1));
    const times = rows.map(({ createdAt }) => createdAt);
    expect(times).toEqual(times.toSorted());
  }
});

it("starts the guest with something new in some channels", () => {
  const unread = Object.entries(data.messages).map(([id, rows]) => [id, rows.length - data.read[id]!]);
  expect(Object.fromEntries(unread)).toMatchObject({ ch_run_thursday_run: 1, ch_run_race_day: 4, ch_run_kit_swap: 0 });
});

it("counts people only, and names everyone who speaks", () => {
  expect(data.clubs.map(({ memberIds }) => memberIds.length)).toEqual([12, 6, 7, 9]);
  expect(allMessages.filter(({ authorId }) => !people.has(authorId))).toEqual([]);
});

it("never leaves a raw mention token, and hides the private channel's name", () => {
  for (const club of data.clubs) {
    for (const { id } of club.channels) {
      for (const { body } of data.messages[id] ?? []) {
        const parts = parseBody(body, people, club.channels);
        expect(parts.filter((part) => part.type === "text" && /<[@#]/.test(part.text))).toEqual([]);
        expect(parts.filter((part) => "name" in part && /^(former|deleted)/.test(part.name))).toEqual([]);
      }
    }
  }
  const film = data.clubs.find(({ id }) => id === "club_film")!;
  const ollies = data.messages["ch_film_friday_film"]!.find(({ id }) => id === "m_0173")!;
  expect(parseBody(ollies.body, people, film.channels)).toContainEqual({
    type: "channel",
    name: "private channel",
    isPrivate: true,
  });
});

it("drops scripted events from channels the guest can't read, and fields it doesn't know", () => {
  const message = { id: "x", channelId: "ch_film_private", authorId: "u_ollie", body: "secret" };
  const readable = new Set(["open"]);
  const loaded = new Set(["m1"]);
  const reaction = { at: 1, type: "reaction", emoji: "🔥", userId: "u" } as const;
  expect(pickEvent({ ...reaction, messageId: "secret" }, readable, loaded)).toEqual([]);
  expect(pickEvent({ ...reaction, messageId: "m1" }, readable, loaded)).toHaveLength(1);
  expect(pickEvent({ at: 1, type: "message", message }, readable, loaded)).toEqual([]);
  expect(
    pickEvent({ at: 1, type: "typing", channelId: "ch_film_private", userId: "u", seconds: 1 }, readable, loaded),
  ).toEqual([]);
  const extra = { ...message, channelId: "open", note: "private" };
  expect(pickEvent({ at: 1, type: "message", message: extra }, readable, loaded)).toEqual([
    { at: 1, type: "message", message: { ...message, channelId: "open" } },
  ]);
  const reply = (parentId: string) => ({ ...message, channelId: "open", parentId });
  expect(pickEvent({ at: 1, type: "message", message: reply("secret") }, readable, loaded)).toEqual([]);
  expect(pickEvent({ at: 1, type: "message", message: reply("m1") }, readable, loaded)).toEqual([
    { at: 1, type: "message", message: reply("m1") },
  ]);
});

it("plays the whole script, but for the agent", () => {
  expect(data.script.slice(0, 5).map(({ type }) => type)).toEqual([
    "presence",
    "typing",
    "message",
    "reaction",
    "typing",
  ]);
  const said = data.script.flatMap((event) => (event.type === "message" ? [event.message.id] : []));
  expect(said).toEqual([
    "gs_01",
    "gs_02",
    "gs_03",
    "gs_04",
    "gs_05",
    "gs_08",
    "gs_09",
    "gs_10",
    "gs_11",
    "gs_12",
    "gs_13",
  ]);
  // Every reaction in it is to something that is there by then.
  const there = new Set([...allMessages.map(({ id }) => id), ...said]);
  const reactedTo = data.script.flatMap((event) => (event.type === "reaction" ? [event.messageId] : []));
  expect(reactedTo).toEqual(["m_0033", "gs_03", "gs_03", "gs_10", "gs_13"]);
  expect(reactedTo.filter((id) => !there.has(id))).toEqual([]);
});

it("shows reactions by people only", () => {
  const reactions = allMessages.flatMap(({ reactions = [] }) => reactions);
  expect(reactions.length).toBeGreaterThan(20);
  expect(reactions.flatMap(({ by }) => by).filter((id) => !people.has(id))).toEqual([]);
});

it("has the meet-ups of the guest's channels, with the time their clocks show", () => {
  const found = data.clubs.flatMap(({ channels }) =>
    channels.flatMap((channel) => (channel.name ? (channel.meetup ?? []) : [])),
  );
  expect(found).toHaveLength(6);
  const run = found.find(({ id }) => id === "mu_run_thursday_run")!;
  expect(run).toMatchObject({ startsLocal: "2026-11-05T19:00", timeZone: "Europe/London", organizerId: "u_fran" });
  expect(run.goingIds).toHaveLength(11);
});

it("lets someone say they are going, in a channel the guest is in", () => {
  expect(data.script.filter(({ type }) => type === "rsvp")).toEqual([
    { at: 24, type: "rsvp", meetupId: "mu_run_thursday_run", userId: "u_nell", going: true },
  ]);
  const event = { at: 1, type: "rsvp", meetupId: "elsewhere", userId: "u_nell", going: true } as const;
  expect(pickEvent(event, new Set(), new Set())).toEqual([]);
});

it("has a copy of every photo, in both sizes and as large as it says", async () => {
  const scripted = data.script.flatMap((event) => (event.type === "message" ? (event.message.photos ?? []) : []));
  const photos = [...allMessages.flatMap(({ photos = [] }) => photos), ...scripted];
  expect(photos).toHaveLength(5);
  for (const { id, type, width, height, description } of photos) {
    expect(description).toBeTruthy();
    const read = async (version: "full" | "preview") =>
      readImageFile(await readFile(new URL(`../../../public${samplePhoto(id, version)}`, import.meta.url)));
    expect(await read("full")).toEqual({ type, width, height, tellsPlace: false });
    expect(await read("preview")).toMatchObject({ width: 800, height: 533 });
  }
});
