// Templates: checking one, filling it for a client, holding its wording to
// the agreement it came from, and the two stores held to the same behaviour.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { check } from "@yesdoc/schema";

import { checkTemplate, exampleUse, fill, memoryTemplates, sqliteTemplates, type Blank, type Template, type Templates } from "../src/templates.ts";
import { checkWording, plain } from "../src/wording.ts";

const TODAY = "2026-12-02";

// An agreement as a business might have it in a Word file.
const AGREEMENT = `LISTING SERVICES AGREEMENT

This agreement is between Dana Okafor Realty (“the Agent”) and ____________ (“the Seller”) for the property at ____________.

1. Services. The Agent will market the property, arrange showings and present every offer to the Seller.

2. Fee. The Seller will pay the Agent a marketing fee of $________ when the listing goes live. The fee is not refundable once photography has been taken.

3. Term. This agreement runs for 90 days from the date below – either party may end it with 7 days’ written notice.

4. Cancellation. The Seller may cancel within 3 business days of signing at no cost.

The Seller confirms they are the registered owner of the property.

Signature: ____________   Date: ____________`;

const blanks: Blank[] = [
  { id: "property", ask: "Property address", example: "12 Elm Street" },
  { id: "fee", ask: "Marketing fee", type: "money", example: 45000 },
];

const body = () => ({
  yesdoc: 1,
  title: "Listing services agreement",
  from: { name: "Dana Okafor Realty", email: "dana@example.com" },
  currency: "CAD",
  parts: [
    { kind: "text", id: "parties", text: "This agreement is between Dana Okafor Realty (\"the Agent\") and {{client.name}} (\"the Seller\") for the property at {{property}}." },
    { kind: "heading", id: "h-services", text: "Services" },
    { kind: "text", id: "services", text: "The Agent will market the property, arrange showings and present every offer to the Seller." },
    { kind: "heading", id: "h-fee", text: "Fee" },
    { kind: "text", id: "fee-text", text: "The Seller will pay the Agent a marketing fee of {{fee}} when the listing goes live. The fee is not refundable once photography has been taken." },
    { kind: "lines", id: "fee-lines", items: [{ id: "marketing", text: "Marketing fee", qty: 1, unitCents: "{{fee}}" }] },
    { kind: "heading", id: "h-term", text: "Term" },
    { kind: "text", id: "term", text: "This agreement runs for 90 days from the date below - either party may end it with 7 days' written notice." },
    { kind: "notice", id: "cancel", text: "The Seller may cancel within 3 business days of signing at no cost." },
    { kind: "acknowledge", id: "owner", text: "The Seller confirms they are the registered owner of the property." },
    { kind: "field", id: "list-date", ask: "What day would you like to list?", type: "date" },
  ],
});

const use = { to: { name: "Sam Rivera", address: "12 Elm Street" }, signer: { name: "Sam Rivera", email: "sam@example.com" }, date: TODAY, values: { property: "12 Elm Street", fee: 45000 } };

test("a template is checked: its blanks, and that filled with examples it could be sent", () => {
  assert.deepEqual(checkTemplate(body(), blanks, TODAY), []);

  const at = (problems: { at: string }[]) => problems.map((p) => p.at);
  assert.deepEqual(at(checkTemplate({ ...body(), to: { name: "Sam" }, signers: [] }, blanks, TODAY)), ["to", "signers"]);
  assert.deepEqual(at(checkTemplate(body(), [blanks[0]], TODAY)), ["parts[4].text", "parts[5].items[0].unitCents"]);
  assert.deepEqual(at(checkTemplate(body(), [...blanks, { id: "spare", ask: "Not used" }], TODAY)), ["blanks.spare"]);
  assert.deepEqual(at(checkTemplate(body(), [...blanks, { id: "Bad Id", ask: "x" }], TODAY)), ["blanks[2]"]);
  assert.deepEqual(at(checkTemplate(body(), [blanks[0], { ...blanks[1], example: "lots" }], TODAY)), ["blanks[1].example"]);
  assert.deepEqual(at(checkTemplate("nope", blanks, TODAY)), ["template"]);

  // A blank can stand for wording, a price or a quantity, never for what a part is or where a code goes.
  const sneaky = body();
  sneaky.from.email = "{{property}}";
  assert.deepEqual(at(checkTemplate(sneaky, blanks, TODAY)), ["from.email"]);
  const unclosed = body();
  unclosed.parts[1]!.text = "Services {{";
  assert.deepEqual(at(checkTemplate(unclosed, blanks, TODAY)), ["parts[1].text"]);

  // What the schema refuses in a document, it refuses in a template: the problem says where.
  const broken = body();
  (broken.parts as unknown[]).push({ kind: "choice", id: "pick", ask: "Pick one", options: [{ id: "a", text: "Only one" }] });
  assert.match(checkTemplate(broken, blanks, TODAY)[0]!.at, /^parts\[11\]/);
});

test("filling a template gives a document that could be sent, with prices as numbers", () => {
  const filled = fill({ body: body(), blanks }, use);
  assert.ok("input" in filled);
  const doc = filled.input;
  assert.deepEqual(check({ ...doc, id: "d" }), []);
  assert.deepEqual(doc.to, use.to);
  assert.deepEqual(doc.signers, [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }]);
  assert.equal(doc.date, TODAY);
  const text = (id: string) => (doc.parts.find((part) => part.id === id) as { text: string }).text;
  assert.equal(text("parties"), 'This agreement is between Dana Okafor Realty ("the Agent") and Sam Rivera ("the Seller") for the property at 12 Elm Street.');
  assert.match(text("fee-text"), /a marketing fee of \$450\.00 when/);
  assert.equal((doc.parts.find((part) => part.id === "fee-lines") as { items: { unitCents: number }[] }).items[0]!.unitCents, 45000);
  // The template itself is not changed by being used.
  assert.equal(body().parts[5]!.items![0]!.unitCents, "{{fee}}");
});

test("a template is not filled until every blank has a value of the right kind", () => {
  const at = (values: Record<string, unknown>, more: object = {}) => {
    const filled = fill({ body: body(), blanks }, { ...use, ...more, values });
    return "problems" in filled ? filled.problems.map((p) => p.at) : [];
  };
  assert.deepEqual(at({ property: "12 Elm Street" }), ["values.fee"]);
  assert.deepEqual(at({ property: "12 Elm Street", fee: "450" }), ["values.fee"]);
  assert.deepEqual(at({ property: "12 Elm Street", fee: 450.5 }), ["values.fee"]);
  assert.deepEqual(at({ property: "{{fee}}", fee: 45000 }), ["values.property"]);
  assert.deepEqual(at({ ...use.values, other: "x" }), ["values.other"]);
  assert.deepEqual(at(use.values, { date: "Dec 2" }), ["date"]);
  assert.deepEqual(at(use.values, { to: { name: "" } }), ["client.name"]);
  // What the schema asks of any document still holds: here, the signer's address.
  assert.deepEqual(at(use.values, { signer: { name: "Sam Rivera", email: "not an address" } }), ["signers[0].email"]);
});

test("an example use fills every blank, so a template can be shown with no client", () => {
  const example = exampleUse([...blanks, { id: "start", ask: "Start date", type: "date" }, { id: "rooms", ask: "Rooms", type: "number" }, { id: "note", ask: "Note" }], TODAY);
  assert.deepEqual(example.values, { property: "12 Elm Street", fee: 45000, start: TODAY, rooms: 1, note: "[Note]" });
});

test("wording carried over word for word passes, whatever the quotes, dashes and spacing", () => {
  const wording = checkWording(body(), AGREEMENT);
  assert.deepEqual(wording.notInSource, []);
  // What the conversion added is named as added, not refused.
  assert.deepEqual(wording.added.map((said) => said.at), ["title", "parts.fee-lines.marketing", "parts.list-date.ask"]);
  // The signature line is meant to go, and the person is shown that it went.
  assert.deepEqual(wording.leftOut, []);
  assert.ok(wording.carriedWords / wording.sourceWords > 0.9, `${wording.carriedWords} of ${wording.sourceWords}`);
});

test("wording that is not in the agreement is named with its part", () => {
  const changed = body();
  changed.parts[2]!.text = "The Agent will market the property and present offers it considers reasonable to the Seller.";
  changed.parts[8]!.text = "The Seller may cancel within 3 business days of signing.";
  const wording = checkWording(changed, AGREEMENT);
  // A reworded clause is caught, and so is a sentence cut short.
  assert.deepEqual(wording.notInSource.map((said) => said.at), ["parts.services", "parts.cancel"]);
  assert.match(wording.notInSource[0]!.text, /considers reasonable/);
  assert.ok(wording.leftOut.some((run) => run.startsWith("The Agent will market the property, arrange showings")), JSON.stringify(wording.leftOut));
});

test("a clause that was dropped is listed as left out", () => {
  const dropped = body();
  dropped.parts = dropped.parts.filter((part) => part.id !== "term" && part.id !== "h-term");
  const wording = checkWording(dropped, AGREEMENT);
  assert.deepEqual(wording.notInSource, []);
  assert.equal(wording.leftOut.length, 1);
  assert.match(wording.leftOut[0]!, /^3\. Term\. This agreement runs for 90 days .* written notice\. 4\. Cancellation$/);
});

test("a piece of wording must match whole words", () => {
  const wording = checkWording({ parts: [{ kind: "text", id: "t", text: "the Sell" }] }, "the Seller pays");
  assert.deepEqual(wording.notInSource, [{ at: "parts.t", text: "the Sell" }]);
  assert.equal(plain("  “Quoted”\n\n text – here "), '"Quoted" text - here');
});

const kinds: [string, () => Templates][] = [
  ["memory", memoryTemplates],
  ["sqlite", () => sqliteTemplates(new DatabaseSync(":memory:"))],
];

for (const [name, make] of kinds) {
  test(`${name}: templates are kept per business, up to a limit, newest change first`, async () => {
    const templates = make();
    const template = (id: string, owner: string, at: string): Template => ({
      id,
      owner,
      name: `Template ${id}`,
      body: body(),
      blanks,
      source: { name: "listing.docx", text: AGREEMENT },
      status: "draft",
      madeBy: "assistant",
      createdAt: at,
      updatedAt: at,
    });
    assert.equal(await templates.add(template("t1", "a1", "2026-12-02T10:00:00.000Z"), 2), true);
    assert.equal(await templates.add(template("t2", "a1", "2026-12-02T10:00:00.000Z"), 2), true);
    assert.equal(await templates.add(template("t3", "a1", "2026-12-02T10:01:00.000Z"), 2), false);
    assert.equal(await templates.add(template("t1", "a2", "2026-12-02T10:01:00.000Z"), 2), false);
    assert.equal(await templates.add(template("t4", "a2", "2026-12-02T10:01:00.000Z"), 2), true);

    assert.deepEqual((await templates.list("a1", 10)).map((row) => row.id), ["t2", "t1"]);
    assert.deepEqual((await templates.list("a2", 10)).map((row) => row.id), ["t4"]);
    const [row] = await templates.list("a1", 1);
    assert.deepEqual(row, { id: "t2", name: "Template t2", status: "draft", madeBy: "assistant", updatedAt: "2026-12-02T10:00:00.000Z", title: "Listing services agreement", blanks });

    const kept = (await templates.get("t1"))!;
    assert.equal(kept.source?.text, AGREEMENT);
    assert.equal(await templates.save({ ...kept, status: "ready", updatedAt: "2026-12-02T10:00:00.000Z" }), true);
    assert.equal((await templates.get("t1"))?.status, "ready");
    assert.deepEqual((await templates.list("a1", 10)).map((row) => row.id), ["t1", "t2"]);
    // Another business can't replace or remove it, and a template that was never added can't be saved.
    assert.equal(await templates.save({ ...kept, owner: "a2" }), false);
    assert.equal(await templates.save(template("t9", "a1", "2026-12-02T11:00:00.000Z")), false);
    assert.equal(await templates.remove("t1", "a2"), false);
    assert.equal(await templates.remove("t1", "a1"), true);
    assert.equal(await templates.get("t1"), undefined);
    assert.equal(await templates.add(template("t3", "a1", "2026-12-02T10:02:00.000Z"), 2), true);
  });
}
