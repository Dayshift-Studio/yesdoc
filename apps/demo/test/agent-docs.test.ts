import assert from "node:assert/strict";
import test from "node:test";

import { agentsMd, llmsTxt, skillMd } from "../src/agents.ts";
import { sampleDoc } from "../src/draft-form.ts";

const facts = {
  publicUrl: "https://sign.example.com",
  connectorUrl: "https://tools.example.com",
  openSend: true,
  connector: true,
  demo: false,
  pilot: true,
  sample: sampleDoc("2026-12-13"),
};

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

test("the published billing choices are separate, and only signature reminders have a manual send action", () => {
  for (const guide of [llmsTxt(facts), agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /payment schedules.*without.*invoices/i);
    assert.match(guide, /sender.*signature reminder/i);
    assert.match(guide, /no automatic payment reminders/i);
  }
});

test("agents keep test agreements separate from client work and explain who can see a notes link", () => {
  for (const guide of [llmsTxt(facts), agentsMd(facts), skillMd(facts)]) {
    assert.match(guide, /fictional.*no CC/i);
    assert.match(guide, /anyone with the (private )?notes link/i);
    assert.doesNotMatch(guide, /sender never sees/i);
  }
});
