import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { fileSealKey, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { sampleDoc } from "../src/draft-form.ts";
import { memoryDrafts, sqliteDrafts } from "../src/drafts.ts";
import { memoryProposals } from "../src/proposals.ts";

const KEY = "a-long-business-key";
const home = mkdtempSync(join(tmpdir(), "yesdoc-gtm-ux-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

async function start(t: { after(fn: () => unknown): void }, extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const docs = memoryDocIndex();
  const drafts = memoryDrafts();
  const proposals = memoryProposals();
  const service = new SigningService({ store, sealKey, demo: true, sealedBy: "test" });
  const app = createApp({
    service,
    store,
    docs,
    drafts,
    proposals,
    businessKey: KEY,
    links: { mailer, from: "YesDoc <sign@yesdoc.test>" },
    publicUrl: "https://yesdoc.test",
    demo: true,
    ...extra,
  });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const origin = "https://yesdoc.test";
  const signIn = await fetch(`${base}/business/signin`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ key: KEY }),
  });
  const cookie = signIn.headers.getSetCookie()[0]!.split(";")[0]!;
  return { base, origin, cookie, mailer, service, docs, drafts, proposals };
}

test("agreement, billing and signed emails set Reply-To to the sender, link YesDoc in HTML footers, and show a post-sign CTA", async (t) => {
  const { base, origin, cookie, mailer } = await start(t);

  // Front page carries the quiet early-access trust note.
  const front = await (await fetch(`${base}/`)).text();
  assert.match(front, /Free while in early access\./);

  // Send a document with a sender email.
  const doc = {
    yesdoc: 1,
    title: "Listing proposal: 12 Elm Street",
    from: { name: "Dana Okafor Realty", email: "dana@okafor.example" },
    to: { name: "Sam Rivera" },
    date: "2026-12-05",
    currency: "CAD",
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@client.example" }],
    parts: [{ kind: "lines", id: "work", items: [{ id: "w1", text: "Photography", qty: 1, unitCents: 45000 }] }],
  };
  const created = await fetch(`${base}/business/new`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ json: JSON.stringify(doc), note: "" }),
  });
  assert.equal(created.status, 303);
  const docId = /\/business\/d\/([^?]+)/.exec(created.headers.get("location")!)![1]!;

  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0]!.to, "sam@client.example");
  assert.equal(mailer.sent[0]!.replyTo, "dana@okafor.example");
  assert.match(mailer.sent[0]!.html ?? "", /Sent with <a href="https:\/\/yesdoc\.test"[^>]*>YesDoc<\/a>/);

  // Freeze and sign as Sam.
  const frozenRes = await fetch(`${base}/d/${docId}/freeze`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ rev: "1" }),
  });
  assert.equal(frozenRes.status, 303);

  const codeRes = await fetch(`${base}/d/${docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const codeLoc = codeRes.headers.get("location")!.replace(/#.*$/, "");
  const signCookies = codeRes.headers.getSetCookie().map((c) => c.split(";")[0]!).join("; ");
  const signHtml = await (await fetch(`${base}${codeLoc}`, { headers: signCookies ? { cookie: signCookies } : {} })).text();
  const demoCode = /class="code">(\d{6})<\/strong>/.exec(signHtml)![1]!;
  const challenge = /name="challenge" value="([^"]+)"/.exec(signHtml)![1]!;

  const signedRes = await fetch(`${base}/d/${docId}/sign`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, ...(signCookies ? { cookie: signCookies } : {}) },
    body: new URLSearchParams({
      challenge,
      code: demoCode,
      name: "Sam Rivera",
      mark: JSON.stringify([[[20, 40], [180, 120]]]),
      agree: "1",
    }),
  });
  assert.equal(signedRes.status, 303);
  assert.equal(signedRes.headers.get("location"), `/d/${docId}?signed=1`);

  // Right after signing (?signed=1), the subtle viral link appears; on plain visits it stays quiet.
  const justSignedHtml = await (await fetch(`${base}/d/${docId}?signed=1`)).text();
  assert.match(justSignedHtml, /Try YesDoc<\/a>/);
  const laterHtml = await (await fetch(`${base}/d/${docId}`)).text();
  assert.doesNotMatch(laterHtml, /Try YesDoc<\/a>/);

  // Wait a tick for async onSigned mail delivery.
  await new Promise((resolve) => setTimeout(resolve, 40));
  const toSigner = mailer.sent.find((one) => one.to === "sam@client.example" && one.subject.startsWith("Signed:"));
  const toSender = mailer.sent.find((one) => one.to === "dana@okafor.example" && one.subject.startsWith("Signed:"));
  assert.ok(toSigner);
  assert.ok(toSender);
  assert.equal(toSigner.replyTo, "dana@okafor.example");
  assert.equal(toSender.replyTo, undefined);
  assert.match(toSigner.html ?? "", /<a href="https:\/\/yesdoc\.test"[^>]*>YesDoc<\/a>/);

  // Sending an invoice also sets Reply-To to the sender's email.
  const invoiced = await fetch(`${base}/business/d/${docId}/invoice`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ amount: "100.00", note: "Deposit" }),
  });
  assert.equal(invoiced.status, 303);
  const billMail = mailer.sent.find((one) => one.subject.includes("Invoice 1"));
  assert.ok(billMail);
  assert.equal(billMail.replyTo, "dana@okafor.example");
});

test("unfinished drafts appear on /business, and blocked proposals can be opened as a draft to fix", async (t) => {
  // Verify sqliteDrafts.recent ordering alongside memoryDrafts.
  const sqlite = sqliteDrafts(new DatabaseSync(":memory:"));
  await sqlite.add({ id: "d-old", owner: "acct", rev: 1, input: { title: "Older quote", parts: [] }, lit: [], answers: {}, at: "2026-12-01T10:00:00Z" });
  await sqlite.add({ id: "d-new", owner: "acct", rev: 1, input: { title: "Newer quote", parts: [] }, lit: [], answers: {}, at: "2026-12-02T10:00:00Z" });
  assert.deepEqual((await sqlite.recent!("acct", 5)).map((d) => d.id), ["d-new", "d-old"]);

  const { base, origin, cookie, drafts, proposals } = await start(t, {
    assistant: {
      say: async () => ({ say: "Ready.", moves: [] }),
    } as any,
  });

  await drafts.add({
    id: "draft_kitchen_12345678",
    owner: "owner",
    rev: 2,
    input: { title: "Kitchen cabinets quote", to: { name: "Priya Shah" }, parts: [] },
    lit: [],
    answers: {},
    at: "2026-12-05T12:00:00Z",
  });

  const listHtml = await (await fetch(`${base}/business`, { headers: { cookie } })).text();
  assert.match(listHtml, /Drafts in progress/);
  assert.match(listHtml, /href="\/business\/build\/draft_kitchen_12345678"/);
  assert.match(listHtml, /Kitchen cabinets quote/);

  // Create a blocked proposal (missing required parts/signers) and verify recovery into a live draft.
  await proposals.add({
    id: "prop_blocked_123456789",
    owner: "owner",
    kind: "new",
    note: "",
    at: "2026-12-05T12:05:00Z",
    status: "waiting",
    input: {
      yesdoc: 1,
      title: "Half-finished roof estimate",
      from: { name: "Northwind Roofing" },
      to: { name: "Alex Kim" },
      date: "2026-12-05",
      currency: "CAD",
      signers: [],
      parts: [],
    } as any,
  });

  const proposedHtml = await (await fetch(`${base}/business/proposed/prop_blocked_123456789`, { headers: { cookie } })).text();
  assert.match(proposedHtml, /Open as a draft to fix/);

  const reopened = await fetch(`${base}/business/build`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ proposal: "prop_blocked_123456789" }),
  });
  assert.equal(reopened.status, 303);
  const buildPath = reopened.headers.get("location")!;
  assert.match(buildPath, /^\/business\/build\//);
  const buildHtml = await (await fetch(`${base}${buildPath}`, { headers: { cookie } })).text();
  assert.match(buildHtml, /Half-finished roof estimate/);
});
