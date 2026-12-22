import assert from "node:assert/strict";
import test from "node:test";
import { supportPage, trustPage } from "../src/legal.ts";

const site = { publicUrl: "https://yesdoc.app", openSend: true, connector: true, demo: false };
const seal = { certificate: "a".repeat(64), timestamped: true, mailed: true, selfMade: true };

test("a visitor can see the scope of link access and reach the wrong-recipient instructions", () => {
  const trust = trustPage(site, {}, seal);
  for (const topic of ["access", "signing", "payments", "verification", "records"]) {
    assert.ok(trust.includes(`href="#${topic}"`) && trust.includes(`id="${topic}"`), topic);
  }
  assert.ok(trust.includes("Anyone with the link") && trust.includes("payment references"));
  assert.ok(trust.includes("private notes link") && trust.includes("CC recipients"));
  assert.ok(trust.includes('href="/support#privacy-help"'));
  const help = supportPage(site, {});
  assert.ok(help.includes('id="privacy-help"') && help.includes("leaves the old link active") && help.includes("Withdraw agreement"));
  assert.ok(help.includes("stop reminders") && help.includes("Leave the link, codes and documents out"));
});

test("payment guidance separates the business’s record from the payment itself and explains how to keep a copy", () => {
  const trust = trustPage(site, {}, seal);
  const support = supportPage(site, {});
  for (const page of [trust, support]) {
    assert.ok(page.includes("YesDoc does not process payments"));
    assert.ok(page.includes("receipt") && page.includes("balance"));
    assert.ok(page.includes("Download job records"));
  }
  assert.ok(trust.includes("Only the sender") && trust.includes('href="/support#sending"'));
  assert.ok(support.includes("Record a payment") && support.includes("Record a refund"));
  assert.ok(support.includes("check the entries") && support.includes("before trying again"));
});

test("a sender can tell how to record a deposit on a schedule versus an invoice", () => {
  const help = supportPage(site, {});
  assert.ok(help.includes("without a payment schedule") && help.includes("Invoices and payments"));
  assert.ok(help.includes("Send the invoice") && help.includes("Record payment"));
  assert.ok(help.includes("same payment twice"));
});

test("only the hosted service describes its storage providers and backup procedure", () => {
  const hosted = trustPage(site, {}, seal);
  assert.ok(hosted.includes("Vercel") && hosted.includes("Convex") && hosted.includes("Resend"));
  assert.ok(hosted.includes('href="/privacy#providers"') && hosted.includes('href="/privacy#retention"'));
  assert.ok(hosted.includes("backup") && hosted.includes("restore") && hosted.includes("recovery time"));
  for (const alternative of [{ ...site, publicUrl: "https://example.test" }, { ...site, demo: true }]) {
    const trust = trustPage(alternative, {}, seal);
    assert.doesNotMatch(trust, /Vercel|Convex|Resend|backup procedure/);
  }
  assert.ok(hosted.includes("December 13, 2026") && hosted.includes("2026-12-13"));
  const support = supportPage(site, {});
  assert.ok(support.includes("December 15, 2026") && support.includes("2026-12-15"));
});

test("seal help distinguishes file integrity from issuer trust and reflects the actual mail and time settings", () => {
  const hosted = trustPage(site, {}, seal);
  assert.ok(hosted.includes("self-issued certificate") && hosted.includes("unknown issuer"));
  assert.ok(hosted.includes("Your PDF stays in your browser") && hosted.includes("SHA-256"));
  assert.ok(hosted.includes("If that request fails") && hosted.includes(seal.certificate));
  assert.ok(hosted.includes("does not independently verify") && hosted.includes("30 days"));
  const demo = trustPage({ ...site, demo: true }, {}, { ...seal, timestamped: false, mailed: false, selfMade: false });
  assert.ok(demo.includes("on screen") && demo.includes("signing time from its own clock"));
  assert.doesNotMatch(demo, /self-issued certificate|independent timestamp|CC recipients|Remember me|Resend/);
});
