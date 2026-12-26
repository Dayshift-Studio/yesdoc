import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";
import { createConnector } from "../src/connector.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryDrafts } from "../src/drafts.ts";
import { memoryProposals } from "../src/proposals.ts";

const home = mkdtempSync(join(tmpdir(), "yesdoc-widget-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });
const quote: DocInput = {
  yesdoc: 1, title: "Cedar fence", currency: "CAD", date: "2026-12-13",
  from: { name: "West End Fence", email: "office@example.test" },
  to: { name: "Barb McLeod" }, signers: [{ id: "barb", name: "Barb McLeod", email: "barb@example.test" }],
  parts: [
    { kind: "lines", id: "work", items: [
      { id: "cedar", text: "Cedar", qty: 80, unit: "ft", unitCents: 5750 },
      { id: "gate", text: "Gate", qty: 1, qtyRange: { min: 1, max: 3 }, unitCents: 35000 },
      { id: "stain", text: "Stain", qty: 1, unitCents: 48000, kind: "optional" },
    ] },
    { kind: "text", id: "scope", text: "Includes removal." },
    { kind: "notice", id: "colour", text: "Choose a stain before installation.", when: { line: "stain" } },
    { kind: "acknowledge", id: "access", text: "The yard will be accessible." },
    { kind: "schedule", id: "schedule", steps: [
      { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
      { id: "balance", text: "Balance", rest: true, due: { date: "2027-05-14" } },
    ] },
  ],
};
const { yesdoc, parts, ...fields } = quote;
const start = { fields, moves: parts.map(part => ({ op: "add_part", part })) };
const moves = [
  { op: "set", id: "cedar", fields: { unitCents: 6000 } },
  { op: "set", id: "scope", fields: { text: "Includes removal and disposal." } },
  { op: "set_doc", fields: { title: "Fence and gate" } },
];
const owner = "fencing";

function setup() {
  const drafts = memoryDrafts(), proposals = memoryProposals(), docs = memoryDocIndex(), mailer = memoryMailer();
  const now = () => new Date("2026-12-13T16:00:00Z");
  const service = new SigningService({ store: new SqliteStore(":memory:"), sealKey, now,
    sender: mailCodeSender(mailer, { from: "YesDoc <sign@example.test>" }), verifyUrl: "https://yesdoc.test/check" });
  const connector = createConnector({
    service, docs, drafts, proposals, now, publicUrl: "https://yesdoc.test",
    read: async () => assert.fail("unexpected document read"),
    tried: async () => assert.fail("unexpected attempt to answer a sent agreement"),
  });
  async function rpc(method: string, params = {}, as = owner) {
    const reply = await connector.handle({ jsonrpc: "2.0", id: 1, method, params }, as);
    assert.ok(reply && !Array.isArray(reply));
    assert.ok(!reply.error, reply.error?.message);
    return reply.result as any;
  }
  const tool = (name: string, args = {}, as = owner) => rpc("tools/call", { name, arguments: args }, as);
  return { rpc, tool, drafts, proposals, docs, service, mailer };
}

test("the sender can try prices and client answers in chat without sharing or persisting them", async () => {
  const { rpc, tool, drafts, proposals, mailer } = setup();
  const tools = (await rpc("tools/list")).tools;
  const meta = (name: string) => tools.find((entry: any) => entry.name === name)?._meta;
  for (const name of ["read_draft", "edit_draft", "preview_draft", "propose_document"])
    assert.equal(meta(name)?.["openai/widgetAccessible"], true, name);
  assert.deepEqual(meta("preview_draft").ui.visibility, ["app"]);
  assert.equal(meta("preview_draft")["openai/visibility"], "private");
  assert.ok(!meta("send_document")?.["openai/widgetAccessible"]);

  const { draftId, preview } = (await tool("start_draft", start)).structuredContent;
  assert.deepEqual(preview.draft, { id: draftId, rev: 1, ready: true });
  assert.deepEqual(preview.blocks[0].items[0].edit, { id: "cedar", qty: 80, unit: "ft", unitCents: 5750 });
  assert.deepEqual(preview.blocks[0].items[1].edit.qtyRange, { min: 1, max: 3 });
  assert.equal(preview.blocks[1].editId, "scope");
  assert.equal(preview.blocks[2].editId, "colour");
  assert.equal(preview.blocks[3].editId, undefined);
  assert.equal(preview.blocks[4].items[0].edit, undefined);
  const before = await drafts.get(draftId);
  const args = { draftId, rev: 1 };
  const first = (await tool("preview_draft", args)).structuredContent;
  assert.deepEqual(first.preview, preview);
  assert.equal(first.trial.parts[2].hidden, true);
  const result = await tool("preview_draft", { ...args, moves, answers: { on: { stain: true }, qty: { gate: 2 }, ack: { access: true } } });
  const after = result.structuredContent;
  assert.equal(after.rev, 1);
  assert.equal(after.draftId, draftId);
  assert.equal(after.preview.title, "Fence and gate");
  assert.equal(after.preview.totals.at(-1).value, "$5,150.00");
  assert.equal(after.preview.blocks[4].items[0].amount, "$1,287.50");
  assert.equal(after.preview.blocks[1].text, "Includes removal and disposal.");
  assert.ok(after.preview.changes.length > 0);
  assert.equal(after.trial.totals.at(-1).value, "$5,980.00");
  assert.equal(after.trial.parts[4].steps[0].amount, "$1,495.00");
  assert.ok(!after.trial.parts[2].hidden);
  assert.equal(after.trial.toTick, 1);
  assert.equal(after.trial.answers.ack, undefined);
  assert.equal(after.trial.sender, true);
  assert.equal(after.trial.sign, undefined);
  assert.equal(after.trial.link + after.trial.signUrl, "");
  assert.doesNotMatch(JSON.stringify(result), /@example|\/d\/|\/business\//);
  assert.deepEqual(await drafts.get(draftId), before);
  assert.deepEqual(await proposals.waiting(5, owner), []);
  assert.deepEqual(mailer.sent, []);
});

test("stale, invalid and foreign draft controls never replace another edit or prepare it for review", async () => {
  const { drafts, tool, proposals, mailer } = setup();
  const { draftId } = (await tool("start_draft", start)).structuredContent;
  const args = { draftId, rev: 1 };
  const before = await drafts.get(draftId);
  for (const name of ["preview_draft", "edit_draft", "read_draft", "propose_document"]) {
    const refused = await tool(name, { ...args, moves }, "someone-else");
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, "not_found");
    assert.doesNotMatch(JSON.stringify(refused), /Barb|McLeod|Cedar|@example/);
  }
  assert.equal((await tool("preview_draft", { draftId })).isError, true);
  for (const move of [
    { op: "set", id: "missing", fields: { text: "test" } },
    { op: "set", id: "gate", fields: { qty: 4 } },
    { op: "set", id: "cedar", fields: { unitCents: 123.4 } },
    { op: "set", id: "stain", fields: { unitCents: 0 } },
    { op: "set", id: "deposit", fields: { percent: 9999 } },
    { op: "set_doc", fields: { title: "" } },
    { op: "set_doc", fields: { from: { name: "Someone else" } } },
    { op: "remove", id: "scope" },
  ]) {
    const response = await tool("preview_draft", { ...args, moves: [...moves, move] });
    assert.equal(response.isError, true, JSON.stringify(move));
    assert.ok(response.structuredContent.problems.length);
  }
  assert.deepEqual(await drafts.get(draftId), before);
  const invalidAnswer = (await tool("preview_draft", { ...args, answers: { qty: { gate: 4 } } })).structuredContent.trial;
  assert.ok(invalidAnswer.problems.length);
  assert.equal(invalidAnswer.answers.qty?.gate, undefined);

  const saved = (await tool("edit_draft", { ...args, moves })).structuredContent;
  assert.equal(saved.preview.draft.rev, 2);
  assert.equal(saved.totalCents, 515000);
  for (const name of ["preview_draft", "edit_draft", "propose_document"]) {
    const rejected = await tool(name, name === "propose_document" ? args : { ...args, moves });
    assert.equal(rejected.isError, true);
    assert.deepEqual(rejected.structuredContent, { code: "stale_draft", rev: 2 });
  }
  assert.deepEqual(await proposals.waiting(5, owner), []);
  assert.equal((await tool("propose_document", { document: quote, rev: 2 })).isError, true);
  const check = (await tool("check_document", { document: quote })).structuredContent;
  assert.equal(check.ok, true);
  const quiet = (await tool("validate_document", { document: quote })).structuredContent;
  const { preview: _card, ...report } = check;
  assert.deepEqual(quiet, report);
  assert.equal((await tool("validate_document", { document: {} })).isError, true);
  assert.doesNotMatch(JSON.stringify(check.preview), /"draft"|"edit"|"editId"/);
  const review = (await tool("propose_document", { draftId, rev: 2 })).structuredContent;
  assert.equal(review.draftId, draftId);
  assert.equal(review.rev, 3);
  assert.equal(review.sent, false);
  assert.equal(review.totalCents, 515000);
  assert.doesNotMatch(JSON.stringify(review.preview), /"draft"|"edit"|"editId"/);
  assert.equal((await tool("propose_document", { draftId, rev: 2 })).isError, true);
  const latest = (await tool("read_draft", { draftId })).structuredContent;
  assert.equal(latest.preview.draft.proposed, true);
  assert.equal(latest.preview.reviewUrl, undefined);
  await tool("edit_draft", { draftId, rev: 3, moves: [{ op: "set_doc", fields: { title: "New draft title" } }] });
  const pending = await proposals.waiting(5, owner);
  assert.equal(pending.length, 1);
  assert.equal(pending[0]!.input.title, "Fence and gate");
  assert.deepEqual(mailer.sent, []);
});

test("a signed change preview respects the recorded deposit and leaves the signed copy and receipt alone", async () => {
  const { tool, service, docs, mailer } = setup();
  const { docId } = await service.create({ ...quote, cc: [{ email: "accounts@example.test" }] });
  await docs.add(docId, new Date().toISOString(), owner);
  const frozen = await service.freeze(docId, 1, { ack: { access: true } });
  const { challengeId } = await service.requestCode(docId, frozen.n, "barb");
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(docId, { challengeId, code, typedName: "Barb McLeod", mark: [[[10, 10], [200, 120], [400, 40]]], agree: true });
  const { p } = await service.payStep(docId, "deposit", { method: "e-transfer", reference: "private-reference" });
  const original = await service.version(docId, frozen.n);
  const signed = await service.sealedPdf(docId);
  const receipt = await service.statementPdf(docId, "receipt", p);
  const { draftId, rev, preview } = (await tool("start_draft", { documentId: docId })).structuredContent;
  assert.equal(preview.draft.revises, true);
  const trial = await tool("preview_draft", { draftId, rev, moves });
  assert.doesNotMatch(JSON.stringify(trial), /@example|private-reference/);
  const steps = trial.structuredContent.trial.parts[4].steps;
  assert.equal(steps[0].amount, "$1,237.50");
  assert.equal(steps[1].amount, "$3,912.50");
  await tool("edit_draft", { draftId, rev, moves });
  const review = (await tool("propose_document", { draftId, rev: rev + 1 })).structuredContent;
  assert.equal(review.draftId, draftId);
  assert.equal(review.rev, rev + 2);
  assert.equal(review.sent, false);
  assert.equal(review.kind, "change order");
  assert.equal(review.preview.draft, undefined);
  assert.equal(review.preview.blocks[4].items[0].amount, "$1,237.50");
  assert.deepEqual(await service.version(docId, frozen.n), original);
  assert.deepEqual(await service.sealedPdf(docId), signed);
  assert.deepEqual(await service.statementPdf(docId, "receipt", p), receipt);
  assert.equal(mailer.sent.length, 1);
});

test("an incomplete draft can still be edited, but an omitted section never looks like a complete quote", async () => {
  const { tool, drafts } = setup();
  const broken = { kind: "lines", id: "other", items: [{ id: "extra", qty: 1, text: "Garden gate" }] };
  const { draftId, rev, preview } = (await tool("start_draft", { moves: [...start.moves, { op: "add_part", part: broken }] })).structuredContent;
  assert.equal(preview.omitted, 1);
  assert.equal(preview.draft.ready, false);
  await drafts.tried(draftId, { qty: { gate: 3 } }, "2026-12-13T15:49:00Z");
  const after = (await tool("preview_draft", { draftId, rev, moves })).structuredContent;
  assert.equal(after.preview.omitted, 1);
  assert.equal(after.preview.draft.ready, false);
  assert.doesNotMatch(JSON.stringify(after.trial), /…|signer@example/);
  assert.equal(after.trial.totals.at(-1).label, "Partial total");
  assert.equal(after.trial.totals.at(-1).value, "$5,150.00");
  assert.deepEqual((await drafts.get(draftId))!.answers, { qty: { gate: 3 } });
  assert.equal((await tool("propose_document", { draftId, rev })).isError, true);

  const form = { pdf: "a".repeat(64), places: [{ signer: "barb", kind: "signature", page: 1, x: 12, y: 12, w: 80, h: 25 }] };
  const pdf = (await tool("start_draft", { ...start, fields: { ...fields, form } })).structuredContent;
  assert.doesNotMatch(JSON.stringify(pdf.preview), /"draft"|"edit"|"editId"/);
  assert.equal((await tool("preview_draft", { draftId: pdf.draftId, rev: pdf.rev })).isError, true);
});

test("concurrent review clicks leave just one waiting proposal, bound to the revision the sender saw", async () => {
  const { tool, proposals, drafts } = setup();
  const { draftId, rev } = (await tool("start_draft", start)).structuredContent;
  const replies = await Promise.all([1, 2].map(() => tool("propose_document", { draftId, rev })));
  const waiting = await proposals.waiting(5, owner);
  assert.equal(waiting.length, 1);
  assert.equal((await drafts.get(draftId))!.proposalId, waiting[0]!.id);
  assert.equal(replies.find(reply => !reply.isError).structuredContent.proposalId, waiting[0]!.id);
  assert.equal(replies.find(reply => reply.isError).structuredContent.code, "stale_draft");
});

test("payments that don't match the total are refused before review and pointed out when they fall short", async () => {
  const { tool, proposals } = setup();
  const paying = (...percents: number[]): DocInput => ({ ...quote, parts: [
    { kind: "lines", id: "work", items: [{ id: "job", text: "Job", qty: 1, unitCents: 10000 }] },
    { kind: "schedule", id: "pay", steps: percents.map((percent, i) => ({ id: `p${i}`, text: `Payment ${i + 1}`, percent })) },
  ] });
  const over = paying(7000, 7000), under = paying(3000, 3000);
  for (const name of ["validate_document", "check_document", "propose_document"]) {
    const refused = await tool(name, { document: over });
    assert.equal(refused.isError, true, name);
    assert.match(refused.content[0].text, /parts\[1\]\.steps: The payments add up to 140% of the total/);
  }
  const { yesdoc: _version, parts: overParts, ...rest } = over;
  const begun = (await tool("start_draft", { fields: rest, moves: overParts.map((part) => ({ op: "add_part", part })) })).structuredContent;
  assert.equal(begun.ready, false);
  assert.equal(begun.stillToSettle[0].at, "pay.steps");
  assert.deepEqual(begun.leftOffThePage, [], "the schedule stays on the page to be fixed");
  assert.equal((await tool("propose_document", { draftId: begun.draftId, rev: 1 })).isError, true);
  assert.deepEqual(await proposals.waiting(5, owner), []);
  // Fixing it, and leaving it short.
  const short = await tool("edit_draft", { draftId: begun.draftId, rev: 1, moves: ["p0", "p1"].map((id) => ({ op: "set", id, fields: { percent: 3000 } })) });
  assert.equal(short.structuredContent.ready, true);
  assert.match(short.content[0].text, /Tell the sender[^]*\$60\.00 of the \$100\.00 total/);
  for (const name of ["validate_document", "propose_document"]) {
    const allowed = await tool(name, { document: under });
    assert.ok(!allowed.isError, name);
    assert.match(allowed.structuredContent.warnings[0].problem, /No payment covers the other \$40\.00/);
    assert.match(allowed.content[0].text, /\$60\.00 of the \$100\.00 total/);
  }
  assert.equal((await tool("validate_document", { document: quote })).structuredContent.warnings, undefined);
});
