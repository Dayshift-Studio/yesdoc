import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { fileSealKey, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryDrafts } from "../src/drafts.ts";
import { memoryProposals } from "../src/proposals.ts";
import { joinPilot } from "../src/pilot.ts";

const day = 86_400_000;
const time = Date.parse("2026-12-15T19:00:00Z");
const ago = (days: number) => new Date(time - days * day).toISOString();
const key = "business-key-tests-only";
const pilot = "flashing-and-shingles-for-western-canada@example.test";

async function start(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-activity-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const accounts = memoryAccounts(), docs = memoryDocIndex(), drafts = memoryDrafts(), proposals = memoryProposals();
  const mailer = memoryMailer(), now = () => new Date(time);
  const service = new SigningService({ store, sealKey: fileSealKey({ dir: home }), demo: true, now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const zero = { agreements: 0, changes: 0, interim: 0, invoices: 0, receipts: 0, paid: 0, bytes: 0 };
  const app = createApp({
    store, service, accounts, docs, drafts, proposals, now, pilot: true, demo: false, businessKey: key,
    publicUrl: base, links: { mailer, from: "YesDoc <sign@example.test>" }, founderEmail: "operator@example.test",
    reviewer: { email: "directory@example.test", passcode: "reviewer-tests-only" },
    usage: async () => ({ totals: zero, month: zero, first: null }),
  });
  const post = (form: Record<string, string>) => fetch(base + "/business/signin", {
    method: "POST", headers: { origin: base }, redirect: "manual", body: new URLSearchParams(form),
  });
  const get = (cookie: string, path = "/business/analytics") =>
    fetch(base + path, { redirect: "manual", headers: { cookie } });
  const owner = (await post({ key })).headers.getSetCookie()[0]!.split(";")[0]!;
  const member = async (id: string, email: string, days = 5) => {
    await accounts.ensure({ id, email, createdAt: ago(days) });
    await joinPilot(store, id, "solo", new Date(ago(days)), false, true);
  };
  return { base, owner, accounts, store, service, docs, drafts, proposals, mailer, get, post, member };
}

test("only the installation owner can see founder analytics, including via the other private tools", async t => {
  const { member, get, post, owner, mailer } = await start(t);
  await member("one", pilot);
  assert.equal((await get("")).status, 303);
  await post({ email: pilot });
  const signed = (await post({ email: pilot, code: mailer.sent[0]!.subject.slice(0, 6) })).headers.getSetCookie()[0]!.split(";")[0]!;
  assert.equal((await get(signed)).status, 404);
  assert.doesNotMatch(await (await get(signed, "/business")).text(), /business\/analytics/);
  const page = await get(owner);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("cache-control")!, /no-store/);
  const html = await page.text();
  assert.match(html, /Founder analytics/);
  assert.ok(html.includes(pilot));
  for (const path of ["/business", "/business/pilots", "/business/usage"])
    assert.match(await (await get(owner, path)).text(), /href="\/business\/analytics"/, path);
  assert.equal(mailer.sent.length, 1);
});

test("the founder sees distinct pilot milestones, ordered follow-ups and no private deal content", async t => {
  const { member, docs, drafts, get, owner, service } = await start(t);
  await member("one", pilot);
  await member("two", "needs-help@example.test");
  await member("three", "waiting@example.test");
  await member("reviewer", "directory@example.test");
  await drafts.add({ owner: "one", id: "hidden-draft", at: ago(4), rev: 1, input: { title: "Secret terms" }, lit: [], answers: {} });
  const { docId } = await service.create({
    title: "Secret job", date:"2026-12-11", currency:"CAD", taxBps:0,
    from:{ name: "Company", email: pilot }, to:{ name: "Somebody" },
    items:[{ id:"scope", text:"Never leak this", qty:1, unitCents:10000 }],
    signers:[{ id:"s", name:"Somebody", email:"someone@example.test" }],
  });
  await docs.add(docId, ago(3), "one");
  const invite = (id: string, days: number) => docs.recordDelivery(id, {
    rev:1, attempted:["s"], failed:[], acceptedAt: ago(days),
  });
  await invite(docId, 3);
  await invite(docId, 2);
  await docs.add("second", ago(2), "one");
  await invite("second", 2);
  await docs.add("failed", ago(1), "two");
  await docs.recordDelivery("failed", { rev:1, attempted:["s"], failed:["s"] });
  const { n } = await service.freeze(docId, 1);
  const { challengeId, demoCode } = await service.requestCode(docId, n);
  await service.sign(docId, { challengeId, code: demoCode!, typedName:"Somebody", mark:[[[5, 7], [190, 88], [430, 11]]], agree:true });
  const text = await (await get(owner)).text();
  for (const [label, n] of [["Accounts",3], ["Draft saved",1], ["Sent to a client",1], ["Client signed",1], ["Sent again",1]] as const) {
    assert.ok(text.includes("<dt>" + label + "</dt><dd>" + n + "</dd>"), label);
  }
  assert.ok(text.includes("Delivery issue"));
  assert.ok(text.indexOf("needs-help@example.test") < text.indexOf(pilot));
  assert.ok(text.includes("3 days ago"));
  assert.doesNotMatch(text, /directory@example|someone@example|Secret terms|Secret job|Somebody|hidden-draft|Never leak/);
  assert.ok(!text.includes(docId));
});

test("historical pilot progress and ordinary verified activity are aggregate only", async t => {
  const { accounts, store, member, get, owner, mailer, post, drafts } = await start(t);
  await member("one", pilot);
  await accounts.ensure({ id: "legacy", email: "legacy@example.test", createdAt: ago(3) });
  await joinPilot(store, "legacy", "solo", new Date(ago(2)));
  await drafts.add({ owner: "legacy", id: "private", at: ago(1), rev: 1, input: {}, lit: [], answers: {} });
  await accounts.ensure({ id: "unknown", email: "unverified@example.test", createdAt: ago(3) });
  await accounts.ensure({ id: "inactive", email: "stale@example.test", createdAt: ago(31) });
  await accounts.ensure({ id: "directory", email: "directory@example.test", createdAt: ago(3) });
  const email = "ordinary@example.test";
  await post({ email });
  await post({ email, code: mailer.sent[0]!.subject.slice(0, 6) });
  const enrolled = await (await get(owner)).text();
  assert.match(enrolled, /<dt>Accounts<\/dt><dd>2<\/dd>/);
  assert.match(enrolled, /<dt>Draft saved<\/dt><dd>1<\/dd>/);
  assert.ok(enrolled.includes(pilot));
  assert.doesNotMatch(enrolled, /legacy@example|ordinary@example/);
  assert.match(enrolled, /opted in/);
  const recent = await (await get(owner, "/business/analytics?group=recent")).text();
  assert.match(recent, /<dt>Accounts<\/dt><dd>1<\/dd>/);
  assert.match(recent, /<dt>Draft saved<\/dt><dd>0<\/dd>/);
  assert.match(recent, /1 account excluded/);
  assert.doesNotMatch(recent, /@example.test|Follow-up/);
});

test("mail to the owner’s login with a different sender still goes out but cannot activate a pilot", async t => {
  const { member, post, mailer, service, docs, base, owner, get } = await start(t);
  await member("one", pilot);
  await post({ email: pilot });
  const cookie = (await post({ email: pilot, code: mailer.sent[0]!.subject.slice(0, 6) })).headers.getSetCookie()[0]!.split(";")[0]!;
  const { docId } = await service.create({
    title: "Self-sign this job", date:"2026-12-11", currency:"CAD", taxBps:0,
    from:{ name: "Company", email: "different@example.test" }, to:{ name: "Owner" },
    items:[{ id:"scope", text:"Painting", qty:1, unitCents:10000 }],
    signers:[{ id:"s", name:"Owner", email:pilot }],
  });
  await docs.add(docId, ago(3), "one");
  const page = await (await fetch(base + "/business/d/" + docId, { headers: { cookie } })).text();
  const mailReview = /name="mailReview" value="([a-f0-9]{64})"/.exec(page)![1]!;
  const response = await fetch(base + "/business/d/" + docId + "/send", {
    method:"POST", redirect:"manual", headers:{ cookie, origin:base }, body:new URLSearchParams({ rev:"1", mailReview }),
  });
  assert.equal(response.status, 303);
  assert.match(mailer.sent.at(-1)!.subject, /Self-sign/);
  assert.equal((await docs.delivery(docId))?.acceptedAt, undefined);
  assert.match(await (await get(owner)).text(), /<dt>Sent to a client<\/dt><dd>0<\/dd>/);
});

test("a founder can open pilot milestones, switch groups and read longer addresses on a phone", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch { return t.skip("no browser here"); }
  const { member, owner, base } = await start(t);
  await member("one", pilot);
  await member("two", "test@example.test");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion:"reduce" });
  page.setDefaultTimeout(4000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  const [name, value] = owner.split("=");
  await page.context().addCookies([{ name, value, url:base }]);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(base + "/business/analytics");
    await page.getByText(pilot, { exact:true }).click();
    await page.getByText("First client invite").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), String(width));
    await page.getByRole("link", { name:"Other accounts" }).click();
    await page.getByText(/Aggregate only/).waitFor();
    assert.equal(await page.getByText(pilot).count(), 0);
  }
});
