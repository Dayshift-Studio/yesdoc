import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sitePage } from "../src/site.ts";
import { supportPage, trustPage } from "../src/legal.ts";
import { pilotContent } from "../src/pilot.ts";

const facts = { publicUrl: "https://yesdoc.app", openSend: true, connector: true, pilot: true, demo: false };

test("help and signing evidence explain real signer choices and recovery", () => {
  const trust = trustPage(facts, {}, { certificate:"sample", timestamped:true, mailed:true, selfMade:true });
  assert.ok(trust.includes("30 days") && trust.includes("paper"));
  assert.ok(trust.includes("CC recipients") && trust.includes("Forget this device"));
  const help = supportPage(facts, {});
  for (const phrase of ["Request a change", "Withdraw request", "Retry failed emails", "wrong person",
    "Record a payment", "payment references", "Forget this device", "Privacy request"]) assert.ok(help.includes(phrase), phrase);
  assert.doesNotMatch(supportPage({ ...facts, connector: false }, {}), /<code>https:\/\/yesdoc.app\/mcp<\/code>/);
});

test("a shared link and the live demo tell the same sender-to-client story", () => {
  const home = sitePage(facts);
  assert.ok(home.includes("Describe the job. Send one link."));
  assert.ok(home.includes("Your client can choose options, sign") && home.includes("approve changes"));
  assert.ok(home.includes("Request a 48-inch gate"));
  assert.ok(home.includes("Loading sample agreement") && home.includes("Try again"));
  const bytes = readFileSync(new URL("../public/og.png", import.meta.url));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  for (const page of [home, sitePage(facts, "/pricing"), supportPage(facts, {})]) {
    assert.ok(page.includes(`property="og:image" content="https://yesdoc.app/static/og.png?v=${version}"`));
    assert.ok(page.includes('property="og:image:alt"') && page.includes('name="twitter:card" content="summary_large_image"'));
  }
});

test("support gives visitors a direct contact, protects private links and keeps the site owner's configured address", () => {
  const contact = supportPage(facts, {});
  assert.ok(contact.includes('href="mailto:zach@dayshift.studio'));
  assert.ok(contact.includes("Keep your agreement link") && contact.includes("verification codes"));
  assert.ok(!contact.includes("and the link of the agreement"));
  const custom = supportPage(facts, {email:"desk@example.test"});
  assert.ok(custom.includes("mailto:desk@example.test") && !custom.includes("zach@dayshift.studio"));
  assert.ok(!supportPage({...facts, publicUrl:"https://example.test"}, {}).includes("zach@dayshift.studio"));
});

test("visitors can inspect a complete agreement and verify the sample without uploading a file", () => {
  const pages = [sitePage(facts), trustPage(facts, {}, {certificate:"sample", timestamped:false, mailed:true, selfMade:true})];
  for (const page of pages) {
    assert.ok(page.includes('href="/static/sample.pdf"') && page.includes("View signed sample"));
    assert.ok(page.includes('href="/check?sample=1"'));
  }
});

test("pilot onboarding makes an active account distinct from a waitlisted pilot spot", () => {
  const joined = { account:"a", plan:"solo" as const, at:"2026-12-11T00:00:00Z", status:"pilot" as const };
  const screen = { plan: joined.plan, email: "j@example.test", full: true };
  const active = pilotContent({ ...screen, joined }).text;
  assert.match(active, /You’re in the pilot/);
  assert.match(active, /Create your first contract/);
  assert.doesNotMatch(active, /You’re on the list|waitlist/);
  const waiting = pilotContent({ ...screen, joined: { ...joined, status: "waitlist" } }).text;
  assert.match(waiting, /You’re on the waitlist/);
  assert.match(waiting, /account is ready/);
  assert.doesNotMatch(waiting, /You’re in the pilot/);
});
