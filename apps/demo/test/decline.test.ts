// A client says no: with their email confirmed, in their own words if they
// like. The sender is told, nobody is chased, and they can change their mind.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

const KEY = "a-long-business-key", CONNECTOR_KEY = "a-connector-key-of-24-chars-or-more";
const dir = mkdtempSync(join(tmpdir(), "yesdoc-decline-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir });
const maya = { id: "s1", name: "Maya Chen", email: "maya@example.com" }, theo = { id: "s2", name: "Theo Park", email: "theo@example.com" };
const input = (signers: DocInput["signers"] = [maya]): DocInput => ({
  yesdoc: 1, title: "Kitchen repaint", date: "2026-12-01", currency: "CAD",
  from: { name: "Half Light", email: "studio@example.com" }, to: { name: "Maya Chen" }, signers,
  parts: [{ kind: "lines", id: "work", items: [{ id: "paint", text: "Paint the kitchen", qty: 1, unitCents: 123400 }] }],
});

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:"), mailer = memoryMailer(), from = "YesDoc <sign@example.com>";
  let at = new Date("2026-12-01T18:00:00Z");
  const now = () => at;
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, docs: memoryDocIndex(), businessKey: KEY, connectorKey: CONNECTOR_KEY, publicUrl: base, demo: false, links: { mailer, from }, now, log: () => {} });
  let cookie = "";
  const get = async (path: string, as = "") => (await (await fetch(base + path, { headers: { accept: "text/html", cookie: as } })).text()).replace(/\s+/g, " ");
  const post = (path: string, fields: Record<string, string>, as = "") => fetch(base + path, { method: "POST", redirect: "manual", headers: { cookie: as, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  cookie = (await post("/business/signin", { key: KEY })).headers.get("set-cookie")!.split(";")[0]!;
  const send = async (doc: DocInput) => /\/business\/d\/([\w-]{22})/.exec((await post("/business/new", { json: JSON.stringify(doc), send: "1" }, cookie)).headers.get("location")!)![1]!;
  const tool = async (name: string, args: unknown) => {
    const response = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${CONNECTOR_KEY}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return ((await response.json()) as any).result;
  };
  /** Sends the form, then again with the code that was emailed. */
  const verified = async (id: string, fields: Record<string, string>) => {
    const asked = (await (await post(`/d/${id}/request`, fields)).text());
    const challenge = /name="challenge" value="([^"]+)"/.exec(asked)![1]!;
    const code = /\b\d{6}\b/.exec(mailer.sent.at(-1)!.text)![0];
    const done = await post(`/d/${id}/request`, { ...fields, challenge, code });
    assert.equal(done.status, 303, await done.text());
    return done.headers.get("set-cookie")!.split(";")[0]!;
  };
  return { get, post, send, tool, verified, service, store, mailer, sender: cookie, base, to: (iso: string) => { at = new Date(iso); }, run: () => fetch(base + "/scheduled/reminders") };
}

test("a client declines with a reason, reminders stop, and they can still change their mind", async (t) => {
  const k = await start(t), id = await k.send(input());
  await k.tool("set_reminders", { documentId: id, everyDays: 2, confirmed: true });
  assert.match(await k.get(`/d/${id}`), /<summary>Decline<\/summary>/);

  // The link alone can't say no for someone.
  const first = await k.post(`/d/${id}/request`, { rev: "1", signer: "s1", declines: "1", text: "We found someone local." });
  assert.equal(first.status, 200);
  assert.equal((await k.service.state(id)).asks.length, 0);

  const me = await k.verified(id, { rev: "1", signer: "s1", declines: "1", text: "We found someone local." });
  assert.match(k.mailer.sent.findLast((one) => /\d{6}/.test(one.text) && one.to === maya.email)!.text, /Enter this code to decline on “Kitchen repaint”/);
  const mine = await k.get(`/d/${id}`, me);
  assert.match(mine, /You declined this/);
  assert.match(mine, /Change my mind/);
  assert.doesNotMatch(mine, /Continue to sign/);
  await assert.rejects(async () => { const { n } = await k.service.freeze(id, 1); await k.service.requestCode(id, n, "s1"); }, /You declined this/);

  // The sender sees it, and nobody is asked to sign.
  const page = await k.get(`/business/d/${id}`, k.sender);
  assert.match(page, /<h2>Maya Chen declined<\/h2>/);
  assert.match(page, /We found someone local\./);
  assert.match(page, /Offer something else/);
  assert.doesNotMatch(page, /Decline request/);
  assert.match(await k.get("/business", k.sender), /<span class="pill focus">Declined<\/span>/);
  const listed = (await k.tool("list_documents", {})).structuredContent.documents[0];
  assert.equal(listed.status, "declined by a signer");
  assert.equal(listed.asksWaiting, undefined);
  const read = (await k.tool("get_document", { documentId: id })).structuredContent.readerAsks;
  assert.equal(read.asks[0].kind, "declined");
  assert.match((await k.tool("answer_ask", { documentId: id, ask: 1, reply: "Please reconsider." })).content[0].text, /declined/);
  assert.match((await k.tool("send_reminder", { documentId: id, revision: 1, confirmed: true })).content[0].text, /A signer declined/);
  const before = k.mailer.sent.length;
  for (let n = 2; n <= 12; n++) { k.to(`2026-12-${String(n).padStart(2, "0")}T15:20:00Z`); await k.run(); }
  assert.equal(k.mailer.sent.length, before, "no reminder and no follow-up");

  // The shared record says that someone declined, never why.
  const shared = JSON.stringify(await (await fetch(`${k.base}/d/${id}/record.json`)).json());
  assert.match(shared, /A signer declined\./);
  assert.doesNotMatch(shared, /someone local/);

  await k.verified(id, { rev: "1", signer: "s1", withdraw: "1" });
  assert.match(await k.get(`/d/${id}`), /Send me a code/);
  assert.equal((await k.service.state(id)).asks[0]!.answered!.how, "withdrawn");
});

test("the sender offers something else, and it is open to sign again", async (t) => {
  const k = await start(t), id = await k.send(input());
  await k.verified(id, { rev: "1", signer: "s1", declines: "1" });
  assert.equal((await k.service.state(id)).asks[0]!.text, "I’m not going ahead with this.");
  await k.service.revise(id, { ...input(), title: "Kitchen repaint, smaller" }, "A smaller job.");
  assert.match(await k.get(`/d/${id}`), /Continue to sign/);
  await assert.rejects(k.service.ask(id, { text: "", declines: true }), /Only a signer can decline/);
});

test("one signer declining stops the others being asked", async (t) => {
  const k = await start(t), id = await k.send(input([maya, theo]));
  await k.verified(id, { rev: "1", signer: "s2", declines: "1" });
  const at = k.mailer.sent.length;
  k.to("2026-12-04T18:00:00Z");
  assert.equal((await k.tool("send_reminder", { documentId: id, revision: 1, confirmed: true })).isError, true);
  assert.equal(k.mailer.sent.length, at);
  assert.match(await k.get(`/business/d/${id}`, k.sender), /On hold/);
});

test("a later signer who opens the link early is told whose turn it is", async (t) => {
  const k = await start(t), id = await k.send(input([{ ...maya, order: 1 }, { ...theo, order: 2 }]));
  const early = await k.get(`/d/${id}?as=s2`);
  assert.match(early, /<strong>Maya Chen signs first\.<\/strong> We’ll email you when it’s your turn\./);
  assert.doesNotMatch(early, /Continue to sign/);
  for (const path of [`/d/${id}?as=s1`, `/d/${id}`]) assert.match(await k.get(path), /Continue to sign/);
});
