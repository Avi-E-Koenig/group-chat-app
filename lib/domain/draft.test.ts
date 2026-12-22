import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  decodeDraft,
  type Draft,
  editDraft,
  EMPTY_DRAFT,
  encodeDraft,
  findSearch,
  pickSuggestion,
  suggest,
} from "./draft.ts";

const fran = { id: "u_fran", name: "Fran Whitlock", token: "<@u_fran>" };
const routes = { id: "c_routes", name: "routes", token: "<#c_routes>" };

function type(draft: Draft, added: string, at = draft.text.length): Draft {
  return editDraft(draft, draft.text.slice(0, at) + added + draft.text.slice(at), at + added.length);
}
function pick(draft: Draft, suggestion: typeof fran, caret = draft.text.length) {
  return pickSuggestion(draft, findSearch(draft, caret)!, suggestion).draft;
}

describe("a draft", () => {
  it("shows names and sends tokens", () => {
    const draft = pick(type(pick(type(EMPTY_DRAFT, "Ask @fr"), fran), "about #"), routes);
    expect(draft.text).toBe("Ask @Fran Whitlock about #routes ");
    expect(encodeDraft(draft)).toBe("Ask <@u_fran> about <#c_routes> ");
  });

  it("leaves a name alone that was only typed", () => {
    expect(encodeDraft(type(EMPTY_DRAFT, "@Fran Whitlock"))).toBe("@Fran Whitlock");
  });

  it("puts a mention in the middle without a second space", () => {
    const draft = pick(type(EMPTY_DRAFT, "Ask @fr first"), fran, 7);
    expect(draft.text).toBe("Ask @Fran Whitlock first");
  });

  it("turns a mention into text once it is changed", () => {
    const draft = pick(type(EMPTY_DRAFT, "@fr"), fran);
    const shorter = editDraft(draft, draft.text.slice(0, 13) + " ", 13);
    expect(encodeDraft(shorter)).toBe("@Fran Whitloc ");
    expect(encodeDraft(type(draft, "@", 0))).toBe("@<@u_fran> ");
  });

  it("keeps every remaining mention on its own name, whatever is typed, pasted or deleted", () => {
    const names = [fran, { id: "a", name: "aa", token: "<@a>" }];
    const step = fc.record({
      from: fc.nat(60),
      to: fc.nat(60),
      insert: fc.stringMatching(/^[a@ ]{0,4}$/),
      pick: fc.option(fc.constantFrom(...names)),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 25, size: "max" }), (steps) => {
        let draft: Draft = EMPTY_DRAFT;
        for (const { from, to, insert, pick } of steps) {
          const [start, end] = [from, to].map((n) => n % (draft.text.length + 1)).toSorted((a, b) => a - b) as [
            number,
            number,
          ];
          const caret = start + insert.length;
          draft = editDraft(draft, draft.text.slice(0, start) + insert + draft.text.slice(end), caret);
          const search = findSearch(draft, caret);
          if (pick && search) draft = pickSuggestion(draft, search, pick).draft;
          for (const mention of draft.mentions) {
            const name = names.find(({ token }) => token === mention.token)!.name;
            expect(draft.text.slice(mention.start, mention.end)).toBe(`@${name}`);
          }
        }
      }),
      { numRuns: 2000 },
    );
  });
});

describe("editing a sent message", () => {
  const people = new Map([["u_fran", { id: "u_fran", name: "Fran Whitlock", avatarSeed: "" }]]);
  const channels = [
    { id: "c_routes", name: "routes", isPrivate: false },
    { id: "c_secret", isPrivate: true as const },
  ];

  it("shows names, and sends back the same tokens if nothing changes", () => {
    const body = "Ask <@u_fran> or <@u_gone>, in <#c_routes> or <#c_secret>.\nThanks";
    const draft = decodeDraft(body, people, channels);
    expect(draft.text).toBe("Ask @Fran Whitlock or @former member, in #routes or #private channel.\nThanks");
    expect(encodeDraft(draft)).toBe(body);
    expect(encodeDraft(type(draft, "Please: ", 0))).toBe(`Please: ${body}`);
  });
});

describe("findSearch", () => {
  const search = (text: string) => findSearch({ text, mentions: [] }, text.length);

  it.each([
    ["@", "@", ""],
    ["hi @fra", "@", "fra"],
    ["hi @Fran W", "@", "Fran W"],
    ["(#rou", "#", "rou"],
    ["line\n@b", "@", "b"],
  ])("finds one in %j", (text, sign, query) => {
    expect(search(text)).toMatchObject({ sign, query });
  });

  it.each(["", "hi", "me@example", "@ hello", "@fran\n", "a#1"])("finds none in %j", (text) => {
    expect(search(text)).toBeNull();
  });

  it("doesn't start again after a chosen name", () => {
    const draft = pick(type(EMPTY_DRAFT, "@fr"), fran);
    expect(findSearch(draft, draft.text.length)).toBeNull();
    expect(findSearch(draft, 6)).toBeNull();
  });
});

describe("suggest", () => {
  const people = new Map(
    ["Ann Fry", "Fran Whitlock", "Zoë O’Hara", "Outsider Fran", "Me Fran"].map((name, i) => [
      `p${i}`,
      { id: `p${i}`, name, avatarSeed: "" },
    ]),
  );
  const open = { topic: "", memberIds: [] };
  const from = {
    people,
    memberIds: ["p0", "p1", "p2", "p4", "gone"],
    viewerId: "p4",
    channels: [
      { ...open, id: "a", name: "race-day", isPrivate: false },
      { ...open, id: "b", name: "committee", isPrivate: true },
      { id: "c", isPrivate: true as const },
    ],
  };
  const names = (sign: "@" | "#", query: string) => suggest({ sign, query, start: 0 }, from).map(({ name }) => name);

  it("offers the channel's members, never yourself or anyone outside it", () => {
    expect(names("@", "")).toEqual(["Ann Fry", "Fran Whitlock", "Zoë O’Hara"]);
    expect(names("@", "outsider")).toEqual([]);
  });

  it("matches the start of any word, first names first, whatever the accents", () => {
    expect(names("@", "fr")).toEqual(["Fran Whitlock", "Ann Fry"]);
    expect(names("@", "zoe o'h")).toEqual(["Zoë O’Hara"]);
  });

  it("offers channels by name, and nothing about one the viewer isn't in", () => {
    expect(names("#", "day")).toEqual(["race-day"]);
    expect(names("#", "")).toEqual(["committee", "race-day"]);
  });
});
