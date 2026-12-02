import assert from "node:assert/strict";
import test from "node:test";

import { room, type Doc } from "../src/index.ts";

const doc: Doc = {
  yesdoc: 1,
  id: "d1",
  title: "Wedding photography",
  from: { name: "Ada Lens Studio" },
  to: { name: "Priya and Tom" },
  date: "2026-12-01",
  currency: "CAD",
  parts: [
    { kind: "text", id: "intro", text: "Coverage for your day." },
    {
      kind: "lines",
      id: "coverage",
      items: [
        { id: "half", text: "Half day", qty: 1, unitCents: 150000, kind: "choice", group: "length", on: true },
        { id: "full", text: "Full day", qty: 1, unitCents: 250000, kind: "choice", group: "length" },
        { id: "album", text: "Printed album", qty: 1, unitCents: 40000, kind: "optional" },
        { id: "prints", text: "Framed prints", qty: 2, unitCents: 9000, kind: "optional", on: true, qtyRange: { min: 1, max: 10 } },
        { id: "travel", text: "Travel", qty: 1, unitCents: 20000 },
      ],
    },
    { kind: "choice", id: "deposit", ask: "Deposit", options: [{ id: "d30", text: "30% now" }, { id: "d50", text: "50% now" }], picked: "d50" },
  ],
  signers: [{ id: "s1", name: "Priya", email: "priya@example.com" }],
};

const wanting = (edit: (d: Doc) => void) => {
  const copy = structuredClone(doc);
  edit(copy);
  return copy;
};
const lines = (d: Doc) => (d.parts[1] as Extract<Doc["parts"][number], { kind: "lines" }>).items;

test("the same document fits with nothing to answer", () => {
  assert.deepEqual(room(doc, structuredClone(doc)), { fits: true, answers: {} });
});

test("ticks, a group pick, a quantity and a question inside the room are answers", () => {
  const wanted = wanting((d) => {
    const items = lines(d);
    items[0]!.on = false;
    items[1]!.on = true;
    items[2]!.on = true;
    items[3]!.qty = 6;
    (d.parts[2] as { picked?: string }).picked = "d30";
  });
  assert.deepEqual(room(doc, wanted), {
    fits: true,
    answers: { on: { album: true }, group: { length: "full" }, qty: { prints: 6 }, choice: { deposit: "d30" } },
  });
});

test("a lower price is outside the room, and what fits is still split out", () => {
  const wanted = wanting((d) => {
    lines(d)[4]!.unitCents = 0;
    lines(d)[2]!.on = true;
  });
  const said = room(doc, wanted);
  assert.equal(said.fits, false);
  assert.deepEqual(said.answers, { on: { album: true } });
  assert.deepEqual(
    said.fits ? [] : said.outside.map((c) => c.at),
    ["travel"],
  );
});

test("a quantity past the range, a fixed line taken off and new wording are outside", () => {
  const past = room(doc, wanting((d) => void (lines(d)[3]!.qty = 11)));
  assert.equal(past.fits, false);
  const dropped = room(doc, wanting((d) => void lines(d).splice(4, 1)));
  assert.equal(dropped.fits, false);
  const worded = room(doc, wanting((d) => void ((d.parts[0] as { text: string }).text = "Coverage, and a second shooter free.")));
  assert.equal(worded.fits, false);
  const answer = room(doc, wanting((d) => void ((d.parts[2] as { picked?: string }).picked = "d10")));
  assert.equal(answer.fits, false);
});
