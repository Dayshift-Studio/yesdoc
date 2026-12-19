import assert from "node:assert/strict";
import test from "node:test";

import type { Ask, Doc } from "@yesdoc/core";
import { businessAsks } from "../src/asks-view.ts";
import { html } from "../src/html.ts";

const doc: Doc = {
  yesdoc: 1, id: "fence", title: "Fence installation", date: "2026-12-11", currency: "CAD",
  from: { name: "Meridian Fence Systems" }, to: { name: "McLeod family" },
  signers: [{ id: "a", name: "Ted McLeod", email: "ted@example.com" }, { id: "b", name: "Barb McLeod", email: "barb@example.com" }],
  parts: [{ kind: "text", id: "start", text: "Install on May 14." }],
};
const request: Ask = { r: 3, signerId: "b", rev: 2, about: "start", at: "2026-12-11T12:00:00Z", text: "May 21 instead?\nKeep <original> price & terms." };
const options = {
  docId: doc.id, doc, to: doc.to.name, asks: [{ ask: request }], rev: 2, signed: false, changeOpen: false,
  anchors: [{ id: "start", partId: "start", kind: "text", label: "Install on May 14." }],
};

test("a request in words identifies the signer and leads to a real revision, a private email or a confirmed decline", () => {
  const page = businessAsks(options).text;
  assert.match(page, /Barb McLeod/);
  assert.match(page, /Install on May 14\./);
  assert.match(page, /May 21 instead\?\nKeep &lt;original&gt; price &amp; terms\./);
  assert.match(page, /href="\/business\/d\/fence\/revise\?form=1&amp;ask=3">Prepare revision/);
  assert.match(page, /href="mailto:barb@example.com"/);
  assert.doesNotMatch(page, /ted@example\.com|\/accept|\/reply/);
  assert.match(page, /<summary>Decline request<\/summary>[\s\S]+?action="\/business\/d\/fence\/ask\/3\/decline"/);
  assert.match(page, /name="rev" value="2"/);
  assert.match(page, /Reason \(optional\)/);
  assert.match(page, /<textarea name="note"[^>]*maxlength="500"[^>]*>/);
  assert.doesNotMatch(page, /<textarea[^>]*required/);
  assert.match(page, />Confirm decline<\/button>/);
});

const drafted = {
  ask: { ...request, draft: "d".repeat(64) },
  changes: [{ at: "start", change: "changed" as const, say: "Install on May 21." }],
  preview: html`<p>Install on May 21. All other terms remain in effect.</p>`,
};

test("the sender can review the full proposed terms before approving a drafted revision or offering an alternative", () => {
  const page = businessAsks({ ...options, asks: [drafted] }).text;
  assert.match(page, /<li class="changed">Install on May 21\.<\/li>/);
  assert.match(page, /<summary>Review &amp; approve<\/summary>[\s\S]*All other terms remain in effect\.[\s\S]*action="\/business\/d\/fence\/ask\/3\/accept"[\s\S]*name="rev" value="2"[\s\S]*>Approve and send revision<\/button>/);
  assert.match(page, /href="\/business\/d\/fence\/revise\?form=1&amp;ask=3">Suggest an alternative/);
  assert.doesNotMatch(page, /\/reply/);
});

test("after signing the sender proposes a change order and can revise the same pending order", () => {
  const signed = { ...options, signed: true, asks: [drafted] };
  const proposal = businessAsks(signed).text;
  assert.match(proposal, /href="\/business\/d\/fence\/change\?form=1&amp;ask=3">Suggest an alternative/);
  assert.match(proposal, />Propose change order<\/button>/);
  assert.match(proposal, /signed agreement stands until/i);
  assert.doesNotMatch(proposal, /can sign the current version|Approve and send revision/);

  const pending = businessAsks({ ...signed, changeOpen: true }).text;
  assert.match(pending, /href="\/business\/d\/fence\/revise\?form=1&amp;ask=3">Suggest an alternative/);
  assert.match(pending, /action="\/business\/d\/fence\/ask\/3\/accept"/);
  assert.match(pending, />Send revised change order<\/button>/);
  assert.doesNotMatch(pending, /Propose change order/);
});

test("editing a PDF request reopens Form Studio on the original agreement, including a signed or pending change", () => {
  const pdf = { ...options, doc: { ...doc, form: { pdf: "a".repeat(64), places: [] } } };
  assert.match(businessAsks(pdf).text, /href="\/business\/upload\?revise=fence&amp;ask=3">Prepare revision/);
  assert.match(businessAsks({ ...pdf, signed: true }).text, /href="\/business\/upload\?change=fence&amp;ask=3">Prepare change order/);
  assert.match(businessAsks({ ...pdf, signed: true, changeOpen: true }).text, /href="\/business\/upload\?revise=fence&amp;ask=3">Revise change order/);
});

test("history distinguishes a withdrawal, a later revision and a proposed change order without offering a second decision", () => {
  const at = "2026-12-12T18:00:00Z";
  const history = businessAsks({ ...options, rev: 4, asks: [
    { ask: { ...request, answered: { how: "withdrawn", at } } },
    { ask: { ...request, r: 4, answered: { how: "superseded", at, rev: 3 } } },
    { ask: { ...request, r: 5, rev: 3, answered: { how: "proposed", at, rev: 4 } } },
  ] }).text;
  assert.match(history, /Withdrawn by the signer/);
  assert.match(history, /Superseded by revision 3/);
  assert.match(history, /You proposed a change order in revision 4/);
  assert.doesNotMatch(history, /<form|undefined|You made the change/);
});

test("a decline appears as a decision, with the optional reason escaped separately from ordinary replies", () => {
  const at = "2026-12-12T18:00:00Z";
  const history = businessAsks({ ...options, asks: [
    { ask: { ...request, answered: { how: "declined", at, note: "Already <booked>" } } },
    { ask: { ...request, r: 4, answered: { how: "replied", at, note: "Let’s discuss Friday." } } },
  ] }).text;
  assert.match(history, /You declined[^<]*Already &lt;booked&gt;/);
  assert.match(history, /You replied[^<]*Let’s discuss Friday\./);
  assert.doesNotMatch(history, /<booked>|You made the change/);
});

test("an old draft cannot overwrite a later revision or address a replacement signer", () => {
  const stale = businessAsks({ ...options, rev: 3, asks: [drafted] }).text;
  assert.doesNotMatch(stale, /mailto:|\/accept|\/decline|Suggest an alternative/);
  assert.match(stale, /earlier revision/);
  const noPreview = businessAsks({ ...options, asks: [{ ask: drafted.ask, changes: drafted.changes }] }).text;
  assert.doesNotMatch(noPreview, /\/accept/);
  assert.match(noPreview, /Prepare revision/);
});

test("a legacy request still allows a reply without implying a verified signer", () => {
  const ask = { ...drafted.ask, signerId: undefined };
  const legacy = businessAsks({ ...options, asks: [{ ...drafted, ask }] }).text;
  assert.match(legacy, /McLeod family asks for a change/);
  assert.match(legacy, /\/ask\/3\/accept/);
  assert.match(legacy, /\/ask\/3\/reply/);
  assert.doesNotMatch(legacy, /\/decline|mailto:/);
  assert.doesNotMatch(businessAsks({ ...options, rev: 3, asks: [{ ...drafted, ask }] }).text, /\/accept/);
});
