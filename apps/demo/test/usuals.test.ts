// "Your usual": kinds of agreement learned from what a business sends.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { check, type Doc } from "@yesdoc/schema";

import { holdsUsualPrefs } from "./usuals-store.ts";
import { CLIENT_SHOWN, alike, kindOfTitle, learnUsuals, matchUsual, memoryUsualPrefs, sqliteUsualPrefs, startFrom, type Sent } from "../src/usuals.ts";

const FROM = { name: "Half Light Photo", email: "hello@halflight.example" };

function wedding(n: number, client: string, date: string, o: { full?: number; cancel?: string; album?: boolean; extra?: string; title?: string } = {}): Sent {
  const doc: Doc = {
    yesdoc: 1,
    id: `w${n}`,
    title: o.title ?? `Wedding photography for ${client}`,
    from: FROM,
    to: { name: client },
    date,
    currency: "CAD",
    parts: [
      { kind: "text", id: `intro${n}`, text: `Congratulations, ${client}. Choose your coverage below.` },
      {
        kind: "lines",
        id: `cov${n}`,
        title: "Coverage",
        items: [
          { id: `half${n}`, text: "Half day, up to 5 hours", qty: 1, unitCents: 180000, kind: "choice", group: "Coverage", on: true },
          { id: `full${n}`, text: "Full day, up to 10 hours", qty: 1, unitCents: o.full ?? 280000, kind: "choice", group: "Coverage" },
          ...(o.album === false ? [] : [{ id: `album${n}`, text: "Printed album, 30 pages", qty: 1, unitCents: 60000, kind: "optional" as const }]),
        ],
      },
      { kind: "field", id: `day${n}`, ask: "Wedding date", type: "date" },
      { kind: "schedule", id: `pay${n}`, title: "Payments", steps: [{ id: `ret${n}`, text: "Retainer to hold the date", percent: 3000, due: { afterSigning: 0 } }, { id: `bal${n}`, text: "Balance", rest: true, due: { date: date } }] },
      { kind: "heading", id: `ht${n}`, text: "Cancelling" },
      { kind: "text", id: `cancel${n}`, text: o.cancel ?? "The retainer is not refundable. Cancel more than 60 days ahead and nothing else is owed." },
      ...(o.extra ? [{ kind: "text" as const, id: `x${n}`, text: o.extra }] : []),
    ],
    signers: [{ id: "s1", name: client, email: `${client.split(" ")[0]!.toLowerCase()}@example.com` }],
  };
  assert.deepEqual(check(doc), [], `wedding ${n} should check`);
  return { docId: `doc-w${n}`, doc };
}

function renovation(n: number, client: string, date: string): Sent {
  const doc: Doc = {
    yesdoc: 1,
    id: `r${n}`,
    title: `Kitchen renovation quote - ${client}`,
    from: FROM,
    to: { name: client, address: `${n} Elm Street` },
    date,
    currency: "CAD",
    parts: [
      { kind: "lines", id: "work", title: "Work", items: [{ id: "demo", text: "Demolition and haul away", qty: 1, unitCents: 250000 }, { id: "cabinets", text: "Cabinets installed", qty: 12, unitCents: 45000 }] },
      { kind: "choice", id: "counter", ask: "Which counter?", options: [{ id: "quartz", text: "Quartz" }, { id: "butcher", text: "Butcher block" }] },
      { kind: "text", id: "warranty", text: "Workmanship is guaranteed for two years." },
    ],
    signers: [{ id: "s1", name: client, email: "c@example.com" }],
  };
  return { docId: `doc-r${n}`, doc };
}

test("titles lose the client, dates and numbers", () => {
  assert.equal(kindOfTitle("Wedding photography for Sam Lee", "Sam Lee"), "Wedding photography");
  assert.equal(kindOfTitle("Kitchen renovation quote - Dana Wu", "Dana Wu"), "Kitchen renovation quote");
  assert.equal(kindOfTitle("Sam's wedding, June 14", "Sam Lee"), "wedding");
  assert.equal(kindOfTitle("Listing agreement: 12 Elm St", "Dana"), "Listing agreement: Elm St");
});

test("two agreements of the same kind read alike; different kinds don't", () => {
  assert.ok(alike(wedding(1, "Sam Lee", "2026-03-01").doc, wedding(2, "Ana Diaz", "2026-04-01").doc) > 0.8);
  assert.ok(alike(wedding(1, "Sam Lee", "2026-03-01").doc, renovation(1, "Dana Wu", "2026-03-02").doc) < 0.3);
});

test("one agreement is not a usual; two of a kind are, with the client and dates taken out", () => {
  assert.deepEqual(learnUsuals([wedding(1, "Sam Lee", "2026-03-01"), renovation(1, "Dana Wu", "2026-03-02")]), []);
  const [usual, more] = learnUsuals([wedding(1, "Sam Lee", "2026-03-01"), renovation(1, "Dana Wu", "2026-03-02"), wedding(2, "Ana Diaz", "2026-04-01")]);
  assert.equal(more, undefined);
  assert.equal(usual!.name, "Wedding photography");
  assert.equal(usual!.count, 2);
  assert.equal(usual!.key, "doc-w1");
  assert.equal(usual!.lastTo, "Ana Diaz");
  assert.ok(!("to" in usual!.input) && !("signers" in usual!.input) && !("date" in usual!.input));
  const text = JSON.stringify(usual!.input);
  assert.ok(!text.includes("Sam") && !text.includes("Ana"), "no client's name is kept");
  assert.ok(usual!.fill.includes("the payment dates"), "the balance date belonged to the last client");
  assert.equal(usual!.input.parts!.length, 6);
});

test("a new one starts from the usual with the new client's name where the last one's was", () => {
  const [usual] = learnUsuals([wedding(1, "Sam Lee", "2026-03-01"), wedding(2, "Ana Diaz", "2026-04-01")]);
  const input = startFrom(usual!, "Priya Shah");
  assert.equal(input.title, "Wedding photography for Priya Shah");
  assert.match(JSON.stringify(input.parts), /Congratulations, Priya Shah\./);
  const nobody = startFrom(usual!);
  assert.equal(nobody.title, "Wedding photography");
  assert.match(JSON.stringify(nobody.parts), /Congratulations, \[client's name\]\./);
  // It checks once the client is set.
  const doc = { yesdoc: 1, id: "x", ...input, to: { name: "Priya Shah" }, date: "2026-05-01", signers: [{ id: "s1", name: "Priya Shah", email: "p@example.com" }] };
  assert.deepEqual(check(doc), []);
});

test("a change made once for one client doesn't stick; made twice, it does", () => {
  const newWords = "The retainer holds your date and is not refundable. Cancel 90 days ahead or more and nothing else is owed.";
  const once = learnUsuals([wedding(1, "Sam Lee", "2026-03-01"), wedding(2, "Ana Diaz", "2026-04-01"), wedding(3, "Bo Chen", "2026-05-01"), wedding(4, "Kai Moe", "2026-06-01", { cancel: newWords, full: 300000, extra: "Drone shots are weather permitting." })])[0]!;
  assert.doesNotMatch(JSON.stringify(once.input), /90 days/);
  assert.doesNotMatch(JSON.stringify(once.input), /Drone/);
  assert.match(JSON.stringify(once.input), /280000/);

  const twice = learnUsuals([
    wedding(1, "Sam Lee", "2026-03-01"),
    wedding(2, "Ana Diaz", "2026-04-01"),
    wedding(3, "Bo Chen", "2026-05-01", { cancel: newWords, full: 300000 }),
    wedding(4, "Kai Moe", "2026-06-01", { cancel: newWords, full: 300000, album: false }),
  ])[0]!;
  assert.match(JSON.stringify(twice.input), /90 days/);
  assert.match(JSON.stringify(twice.input), /300000/);
  assert.match(JSON.stringify(twice.input), /Printed album/, "dropped once, the album stays");
  assert.ok(twice.learned.some((line) => line.includes("Full day") && line.includes("$3,000.00")), twice.learned.join(" | "));
  assert.ok(twice.learned.some((line) => line.includes("newer wording")), twice.learned.join(" | "));
});

test("a usual can be renamed, forgotten, or changed by hand, and a change by hand holds until two sends say otherwise", () => {
  const sent = [wedding(1, "Sam Lee", "2026-03-01"), wedding(2, "Ana Diaz", "2026-04-01")];
  assert.equal(learnUsuals(sent, [{ key: "doc-w1", name: "Weddings", at: "2026-04-02" }])[0]!.name, "Weddings");
  assert.deepEqual(learnUsuals(sent, [{ key: "doc-w1", forgotten: true, at: "2026-04-02" }]), []);

  const usual = learnUsuals(sent)[0]!;
  const tweak = startFrom(usual);
  assert.match(JSON.stringify(tweak.parts), /Congratulations, \[client's name\]\./);
  (tweak.parts as { id: string; text?: string }[]).find((part) => part.text?.startsWith("The retainer"))!.text = "Cancel any time up to 30 days ahead.";
  const tweaked = learnUsuals(sent, [{ key: "doc-w1", draftId: "d1", at: "2026-04-05" }], new Map([["d1", tweak]]))[0]!;
  assert.ok(tweaked.tweaked);
  assert.match(JSON.stringify(tweaked.input), /30 days ahead/);
  assert.match(JSON.stringify(startFrom(tweaked, "Maya Ross").parts), /Congratulations, Maya Ross\./, "the client's place survives a change by hand");
  assert.deepEqual(tweaked.learned.filter((line) => line.includes("Congratulations")), []);
  const later = [...sent, wedding(3, "Bo Chen", "2026-05-01")];
  assert.match(JSON.stringify(learnUsuals(later, [{ key: "doc-w1", draftId: "d1", at: "2026-04-05" }], new Map([["d1", tweak]]))[0]!.input), /30 days ahead/, "one send doesn't outvote a change by hand");
});

test("people and agents name a usual in their own words", () => {
  const usuals = learnUsuals([wedding(1, "Sam Lee", "2026-03-01"), wedding(2, "Ana Diaz", "2026-04-01"), renovation(1, "Dana Wu", "2026-03-02"), renovation(2, "Lee Park", "2026-05-02")]);
  assert.equal(usuals.length, 2);
  assert.equal(matchUsual(usuals, "wedding for Sam, June 14")?.name, "Wedding photography");
  assert.equal(matchUsual(usuals, "a kitchen for the Parks")?.name, "Kitchen renovation quote");
  assert.equal(matchUsual(usuals, "a quote for dog walking"), undefined);
  assert.equal(matchUsual(usuals, usuals[1]!.key)?.key, usuals[1]!.key);
});

test("both stores keep one record per usual", async () => {
  await holdsUsualPrefs(memoryUsualPrefs());
  await holdsUsualPrefs(sqliteUsualPrefs(new DatabaseSync(":memory:")));
});

test("agreements sent the same day count in the order they were sent", () => {
  const newWords = "Cancel 90 days ahead or more and nothing else is owed.";
  const day = "2026-06-01";
  const usual = learnUsuals([wedding(1, "Sam Lee", day), wedding(2, "Ana Diaz", day), wedding(3, "Bo Chen", day, { cancel: newWords, full: 300000 }), wedding(4, "Kai Moe", day, { cancel: newWords, full: 300000 })])[0]!;
  assert.match(JSON.stringify(usual.input), /90 days/);
  assert.ok(usual.learned.some((line) => line.includes("is now $3,000.00, was $2,800.00")), usual.learned.join(" | "));
});

test("the same form sent twice is a usual, named by the form when the titles differ, signed where most recent sends had it", () => {
  const form = (n: number, client: string, x: number): Sent => {
    const doc: Doc = {
      yesdoc: 1, id: `f${n}`, title: ["", "Listing, 40 Sample Avenue", `Seller agreement - ${client}`, `Exclusive listing for ${client}`][n]!, from: FROM, to: { name: client }, date: `2026-0${n}-01`, currency: "CAD",
      parts: [{ kind: "text", id: "what", text: `${client} lists with us for 90 days.` }],
      signers: [{ id: "seller", name: client, email: "s@example.com" }],
      form: { pdf: "a".repeat(64), name: "Exclusive Seller Listing Agreement", places: [{ signer: "seller", kind: "signature", page: 2, x, y: 100, w: 200, h: 20 }] },
    };
    return { docId: `doc-f${n}`, doc };
  };
  const [usual] = learnUsuals([form(1, "Pat Olson", 50), form(2, "Dana Wu", 60), form(3, "Sam Lee", 60)]);
  assert.equal(usual!.name, "Exclusive Seller Listing Agreement");
  assert.deepEqual(usual!.form?.signers, ["seller"]);
  assert.equal(usual!.form?.places[0]!.x, 60);
  const input = startFrom(usual!, "Ana Diaz");
  assert.equal(input.form?.pdf, "a".repeat(64));
  assert.match(JSON.stringify(input.parts), /Ana Diaz lists with us/);
  assert.equal(matchUsual([usual!], "a seller listing for Ana")?.key, usual!.key);
});
