import assert from "node:assert/strict";
import test from "node:test";
import { check, obligations, previewDoc, type Doc } from "@yesdoc/core";

import { agentsMd, llmsTxt, skillMd } from "../src/agents.ts";
import { sampleDoc } from "../src/draft-form.ts";
import { retainerOverview } from "../src/retainer.ts";

const facts = {
  publicUrl: "https://sign.example.com",
  connectorUrl: "https://tools.example.com",
  openSend: true,
  connector: true,
  demo: false,
  pilot: true,
  sample: sampleDoc("2026-12-13"),
};

test("each public agent guide opens with both people's roles on the same agreement", () => {
  for (const render of [llmsTxt, agentsMd, skillMd]) {
    for (const connector of [true, false]) {
      const intro = render({ ...facts, connector }).split("\n## ")[0]!;
      assert.match(intro, /agent-first/i);
      assert.match(intro, /sender.*draft.*approv/i);
      assert.match(intro, /recipient.*same link.*own AI.*private notes/i);
      assert.match(intro, /sign.*browser.*without a YesDoc account/i);
    }
  }
});

test("a buyer can check the offer, payment handling and signing evidence before the integration instructions", () => {
  const intro = llmsTxt(facts).split("## For agents")[0]!;
  assert.match(intro, /free pilot/i);
  assert.match(intro, /proposed|planned/i);
  assert.match(intro, /individual accounts.*shared templates and team records.*planned for Business/i);
  assert.match(intro, /record.*deposit/i);
  assert.match(intro, /does not process payments/i);
  assert.match(intro, /anyone with the (agreement )?link/i);
  assert.match(intro, /inbox.*identity/i);
  for (const path of ["/pricing", "/trust", "/privacy", "/support", "/static/sample.pdf"]) {
    assert.ok(intro.includes(facts.publicUrl + path), path);
  }
  assert.doesNotMatch(llmsTxt({ ...facts, pilot: false }), /pilot/i);
  const demo = llmsTxt({ ...facts, demo: true });
  assert.match(demo, /demo.*on screen/i);
  assert.doesNotMatch(demo, /free pilot/i);
});

test("both assistant guides distinguish a review link from an approved send and account for copied recipients", () => {
  for (const guide of [agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /review link/i);
    assert.match(guide, /explicit approval/i);
    assert.match(guide, /`to`.*`cc`.*`totalCents`/i);
    assert.match(guide, /`draftId`.*`rev`/i);
    assert.match(guide, /`mailed`.*inbox/i);
    assert.match(guide, /https:\/\/tools\.example\.com\/mcp/);
  }
  const offline = { ...facts, connector: false, openSend: false, pilot: false, demo: true };
  for (const guide of [agentsMd(offline), skillMd(offline)]) {
    assert.doesNotMatch(guide, /send_document|upload_form|\/api\/send/);
    assert.ok(guide.includes(facts.publicUrl + "/business/new?parts=sample"));
    assert.match(guide, /demo.*on screen/i);
  }
});

test("only the business records money after it changes hands and an uncertain submission requires a review", () => {
  for (const render of [agentsMd, skillMd]) {
    for (const connector of [true, false]) {
      const guide = render({ ...facts, connector });
      assert.match(guide, /all required signers/i);
      assert.match(guide, /does not process payments/i);
      if (connector) {
        assert.match(guide, /`get_document`.*`record_payment`.*`paymentRevision`/s);
        assert.match(guide, /refund.*`refund: true`/i);
        assert.match(guide, /never retry automatically/i);
      } else {
        assert.doesNotMatch(guide, /record_payment|paymentRevision/);
      }
    }
  }
});

test("the published billing choices are separate, and payment reminders are the sender's to turn on", () => {
  for (const guide of [llmsTxt(facts), agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /payment schedules.*without.*invoices/i);
    assert.match(guide, /sender.*signature reminder/i);
    assert.match(guide, /turn on payment reminders.*`set_payment_reminders`.*3 days before/i);
  }
});

test("agents keep test agreements separate from client work and explain who can see a notes link", () => {
  for (const guide of [llmsTxt(facts), agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /fictional.*no CC/i);
    assert.match(guide, /anyone with the (private )?notes link/i);
    assert.doesNotMatch(guide, /sender never sees/i);
  }
});

test("a received PDF goes to private self-review while an existing signature request stays with its issuer", () => {
  for (const guide of [agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /upload_form.*selfSign: true/);
    assert.match(guide, /DocuSign.*original invitation/i);
    assert.match(guide, /deadline.*review/i);
    assert.match(guide, /private file transfer/i);
    assert.match(guide, /never.*public.*URL/i);
    assert.match(guide, /localSha256.*application\/pdf.*Bearer.*redirect/i);
    assert.match(guide, /uploadUrl.*token/i);
    assert.ok(guide.includes(facts.publicUrl + "/business/upload?self=1"));
    assert.match(guide, /chat.*support.*attachment/i);
    assert.match(guide, /separate approval/i);
  }
});

test("business agents discover one-time scheduling and know who watches for the supplier update", () => {
  for (const guide of [agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /enable_schedule.*confirmed: true/);
    assert.match(guide, /trusted source.*reference/i);
    assert.match(guide, /offer_schedule.*eventId.*timeZone/);
    assert.match(guide, /get_document.*scheduling.*reschedule/);
    assert.match(guide, /cancel_schedule.*fresh approval/i);
    assert.match(guide, /YesDoc does not monitor/i);
    assert.match(guide, /never share the agreement link/i);
  }
  assert.match(llmsTxt(facts).split("## For agents")[1]!, /delivery.*agents\.md/i);
  for (const render of [llmsTxt, agentsMd, skillMd]) {
    assert.doesNotMatch(render({ ...facts, connector: false }), /enable_schedule|offer_schedule|cancel_schedule/);
  }
});

test("the documented retainer shows six real monthly balances on one agreement, including after a partial payment", () => {
  for (const guide of [agentsMd(facts), skillMd(facts)]) {
    const section = guide.split("### A fixed monthly retainer")[1];
    assert.ok(section);
    const parts = JSON.parse(/```json\n([^]*?)\n```/.exec(section)![1]!);
    const { tax: _tax, ...sample } = facts.sample;
    const doc: Doc = { ...sample, id: "care", parts, currency: "CAD" };
    assert.deepEqual(check(doc), []);
    assert.equal(previewDoc(doc).shown.totalCents, 300000);
    const due = obligations(doc, {}, { totalCents: 300000, today: "2027-02-01", signedOn: "2026-12-18", paidCents: 0,
      payments: [{ p: 1, step: "monthly.1", kind: "payment", amountCents: 30000, paidOn: "2027-01-03",
        at: "2027-01-03T11:30:00Z", method: "e-transfer", source: "recorded" }] });
    assert.deepEqual(due.steps.filter(step => step.cents).map(step => step.cents), Array(6).fill(50000));
    const view = retainerOverview(due, "CAD")!.text;
    assert.match(view, /Jan 2027.*\$200\.00 left.*Feb 2027.*Due today.*Jun 2027.*Upcoming/s);
    assert.doesNotMatch(view, /Jul 2027/);
    assert.match(section, /does not charge anyone automatically/i);
    const term = JSON.parse(/make the term `({[^`]*})`/.exec(section)![1]!);
    const monthly: Doc = { ...doc, parts: parts.map((part: { kind: string }) => part.kind === "term" ? term : part) };
    assert.deepEqual(check(monthly), []);
    assert.equal(obligations(monthly, {}, { totalCents: 300000, today: "2027-06-15", signedOn: "2026-12-18", paidCents: 0 }).agreedCents, 350000, "a seventh month once notice for June is too late");
  }
});
