// Signing within limits, through the reader's connector and the person's
// email: the assistant asks, the person signs the permission themselves, the
// assistant then signs only what the sender allows and the limits cover, and
// the person can undo it and revoke the permission from their email.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, memoryMailer, mailCodeSender, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryPermissions } from "../src/permissions.ts";

const KEY = "a-long-business-key";
const home = mkdtempSync(join(tmpdir(), "yesdoc-agent-signing-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });
const mark = [[[10, 10], [200, 120], [400, 40]]];

const order = (change: Partial<DocInput> = {}): DocInput => ({
  yesdoc: 1,
  title: "Paper supplies, December",
  from: { name: "Northside Office", email: "orders@northside.example" },
  to: { name: "Maya Chen" },
  date: "2026-12-03",
  currency: "CAD",
  parts: [
    { kind: "lines", id: "order", items: [{ id: "paper", text: "Copy paper, case", qty: 2, unitCents: 6_000 }] },
    { kind: "acknowledge", id: "terms", text: "Payment is due in 30 days." },
  ],
  signers: [{ id: "maya", name: "Maya Chen", email: "maya@example.com" }],
  whoMaySign: "person_or_agent",
  agentUndoHours: 24,
  ...change,
});

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const clock = { t: Date.parse("2026-12-03T16:00:00Z") };
  const now = () => new Date(clock.t);
  const from = "yesdoc <sign@example.com>";
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), verifyUrl: "http://yesdoc.test/check", now });
  const permissions = memoryPermissions();
  const server: Server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, docs: memoryDocIndex(), businessKey: KEY, publicUrl: base, demo: false, links: { mailer, from }, permissions, now, log: () => {} });
  t.after(() => server.close());

  const signedIn = await fetch(`${base}/business/signin`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ key: KEY }) });
  const business = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  const send = async (doc: DocInput) => {
    const response = await fetch(`${base}/business/new`, { method: "POST", redirect: "manual", headers: { cookie: business, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ json: JSON.stringify(doc), send: "1" }) });
    return /\/business\/d\/([\w-]{22})/.exec(response.headers.get("location") ?? "")![1]!;
  };
  let nextId = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const response = await fetch(`${base}/mcp/reader`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: (nextId += 1), method, params }) });
    return (await response.json()) as any;
  };
  const tool = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args })).result;
  const lastCode = () => /^\s{4}(\d{6})$/m.exec(mailer.sent.findLast((mail) => mail.subject.includes("code"))!.text)![1]!;
  /** The person signs a document themselves, with the code emailed to them. */
  const signInPerson = async (docId: string, answers: Record<string, unknown>) => {
    const { rev } = await service.state(docId);
    const { n } = await service.freeze(docId, rev, answers);
    const { challengeId } = await service.requestCode(docId, n);
    await service.sign(docId, { challengeId, code: lastCode(), typedName: "Maya Chen", mark, agree: true });
  };
  const page = async (path: string, fields?: Record<string, string>) => {
    const response = await fetch(path.startsWith("http") ? path : base + path, fields ? { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) } : { redirect: "manual" });
    return { status: response.status, text: await response.text() };
  };
  return { base, send, rpc, tool, service, clock, mailer, permissions, signInPerson, page };
}

test("the assistant signs within the permission its person signed; the person can undo it and revoke from their email", async (t) => {
  const { base, send, rpc, tool, service, mailer, permissions, signInPerson, page } = await start(t);
  const tools = (await rpc("tools/list")).result.tools.map((one: any) => one.name);
  for (const name of ["ask_for_permission", "sign_within_permission", "stop_signing_for_me"]) assert.ok(tools.includes(name), name);
  assert.match((await rpc("initialize", { protocolVersion: "2025-06-18" })).result.instructions, /standing permission/);

  // The assistant asks; nothing works until the person signs the permission themselves.
  const asked = await tool("ask_for_permission", { name: "Maya Chen", email: "maya@example.com", agent_name: "Claude", limits: { senders: "any" } });
  assert.equal(asked.isError, undefined, asked.content[0].text);
  const { key, permission, link } = asked.structuredContent;
  assert.equal(link, `${base}/d/${permission}`);
  assert.match(asked.structuredContent.suggested.join(" "), /From any business/);
  // The permission is drawn in the card, each limit a question, for the person to answer and sign there.
  const drawn = asked.structuredContent.view;
  assert.equal(drawn.title, "Standing permission for my agent to sign");
  assert.deepEqual(drawn.parts.filter((part: any) => part.kind === "choice").map((part: any) => [part.id, part.picked]), [["senders", "any"], ["kinds", "both"], ["per-agreement", "c25000"], ["per-month", "c100000"], ["per-day", "n2"], ["ends", "d2027-06-03"]]);
  assert.deepEqual(drawn.sign, { rev: 1 });
  assert.equal(typeof asked._meta["yesdoc/pass"], "string");
  const listed = (await rpc("tools/list")).result.tools;
  assert.equal(listed.find((one: any) => one.name === "ask_for_permission")._meta.ui.resourceUri, listed.find((one: any) => one.name === "try_answers")._meta.ui.resourceUri);
  const docId = await send(order());
  const early = await tool("sign_within_permission", { link: `${base}/d/${docId}`, permission_key: key, answers: { ack: { terms: true } } });
  assert.equal(early.isError, true);
  assert.equal(early.structuredContent.code, "permission_waiting");
  assert.equal((await tool("sign_within_permission", { link: `${base}/d/${docId}`, permission_key: "not-a-key" })).isError, true);

  await signInPerson(permission, { ack: { bound: true } });

  // Inside every limit: the assistant can sign, and does.
  assert.match((await tool("try_answers", { link: `${base}/d/${docId}`, answers: {} })).structuredContent.view.agent, /Northside Office lets your own assistant sign this for you.*undo it for 24 hours/);
  const check = await tool("sign_within_permission", { link: `${base}/d/${docId}`, permission_key: key, answers: { ack: { terms: true } }, check_only: true });
  assert.equal(check.structuredContent.canSign, true, check.content[0].text);
  assert.equal((await service.state(docId)).status, "open");
  const signed = await tool("sign_within_permission", { link: `${base}/d/${docId}`, permission_key: key, answers: { ack: { terms: true } } });
  assert.equal(signed.structuredContent.signed, true, signed.content[0].text);
  assert.equal(signed.structuredContent.undoUntil, "2026-12-04T16:00:00.000Z");
  const state = await service.state(docId);
  assert.equal(state.signed?.byAgent?.agent.label, "Claude");
  assert.equal((await permissions.get(permission))?.signed?.docId, permission);
  // The card, the signer's page and the business's page all say it was the agent.
  assert.match(signed.structuredContent.view.closed, /Signed for Maya Chen by their agent, Claude, under their standing permission/);
  assert.match((await page(`/d/${docId}`)).text, /For Maya Chen, by their agent/);

  // The person is told, with a link to undo it and one to revoke the permission.
  const told = mailer.sent.findLast((mail) => mail.subject === 'Your agent signed "Paper supplies, December" for you')!;
  assert.equal(told.to, "maya@example.com");
  assert.match(told.text, /Claude signed "Paper supplies, December" from Northside Office for you \(\$120\.00 CAD\)/);
  const undo = new RegExp(`${base}/d/${docId}/undo/[\\w-]{22}`).exec(told.text)![0];
  const revoke = new RegExp(`${base}/p/${permission}/revoke/[\\w-]{22}`).exec(told.text)![0];

  // A forged undo link does nothing; the real one asks first, then undoes.
  assert.equal((await page(`/d/${docId}/undo/${"x".repeat(22)}`)).status, 404);
  assert.match((await page(undo)).text, /Undo your agent&#39;s signature\?/);
  assert.equal((await service.state(docId)).status, "signed");
  assert.match((await page(undo, {})).text, /is undone/);
  assert.equal((await service.state(docId)).status, "open");
  assert.deepEqual(await permissions.uses(permission), []);

  // Outside the limits: nothing is signed, and the assistant hears why.
  const big = await send(order({ title: "Office chairs", parts: [{ kind: "lines", id: "order", items: [{ id: "chair", text: "Chair", qty: 4, unitCents: 30_000 }] }] }));
  const refused = await tool("sign_within_permission", { link: `${base}/d/${big}`, permission_key: key });
  assert.equal(refused.structuredContent.canSign, false);
  assert.match(refused.content[0].text, /over your \$250\.00 limit for one agreement/);
  assert.equal((await service.state(big)).status, "open");

  // A sender who wants a person gets one.
  const lease = await send(order({ title: "Lease", whoMaySign: undefined, agentUndoHours: undefined }));
  assert.match((await tool("sign_within_permission", { link: `${base}/d/${lease}`, permission_key: key, answers: { ack: { terms: true } } })).content[0].text, /Northside Office asks for a person to sign this one/);

  // Revoked from the email: the assistant can't sign anything more.
  assert.match((await page(revoke)).text, /Revoke your agent&#39;s permission\?/);
  assert.match((await page(revoke, {})).text, /can&#39;t sign anything more for you/);
  const after = await tool("sign_within_permission", { link: `${base}/d/${docId}`, permission_key: key, answers: { ack: { terms: true } } });
  assert.match(after.content[0].text, /permission was revoked/);
  assert.equal((await service.state(docId)).status, "open");
});

test("with the suggested limits, only a business the person already signed with counts, and the assistant can stop itself", async (t) => {
  const { base, send, tool, service, signInPerson } = await start(t);
  const { key, permission } = (await tool("ask_for_permission", { name: "Maya Chen", email: "maya@example.com", agent_name: "Claude" })).structuredContent;
  // The person keeps the suggestions but one: they pick $100 for any one agreement.
  await signInPerson(permission, { ack: { bound: true }, choice: { "per-agreement": "c10000" } });

  const first = await send(order({ title: "First order" }));
  const unknown = await tool("sign_within_permission", { link: `${base}/d/${first}`, permission_key: key, answers: { ack: { terms: true } } });
  assert.match(unknown.content[0].text, /first agreement from Northside Office/);
  // The person signs the first one themselves; after that, the business is known.
  await signInPerson(first, { ack: { terms: true } });
  const second = await send(order({ title: "Second order" }));
  // $120 is over the $100 the person picked, though the suggestion was $250.
  assert.match((await tool("sign_within_permission", { link: `${base}/d/${second}`, permission_key: key, answers: { ack: { terms: true } } })).content[0].text, /over your \$100\.00 limit/);
  const small = await send(order({ title: "Small order", parts: [{ kind: "lines", id: "order", items: [{ id: "paper", text: "Copy paper, case", qty: 1, unitCents: 6_000 }] }, { kind: "acknowledge", id: "terms", text: "Payment is due in 30 days." }] }));
  assert.equal((await tool("sign_within_permission", { link: `${base}/d/${small}`, permission_key: key, answers: { ack: { terms: true } } })).structuredContent.signed, true);
  // The permission itself is never the assistant's to sign, nor an agreement for someone else.
  assert.match((await tool("sign_within_permission", { link: `${base}/d/${permission}`, permission_key: key })).content[0].text, /permission itself/);
  const other = await send(order({ title: "For Lee", signers: [{ id: "lee", name: "Lee", email: "lee@example.com" }] }));
  assert.match((await tool("sign_within_permission", { link: `${base}/d/${other}`, permission_key: key, answers: { ack: { terms: true } } })).content[0].text, /for someone else to sign/);

  assert.equal((await tool("stop_signing_for_me", { permission_key: key })).structuredContent.revoked, true);
  const third = await send(order({ title: "Third order" }));
  assert.match((await tool("sign_within_permission", { link: `${base}/d/${third}`, permission_key: key, answers: { ack: { terms: true } } })).content[0].text, /revoked/);
  assert.equal((await service.state(third)).status, "open");
});

test("bad limits are refused before anything is made", async (t) => {
  const { tool } = await start(t);
  const result = await tool("ask_for_permission", { name: "Maya Chen", email: "maya@example.com", agent_name: "Claude", limits: { perAgreementCents: 500_000, perMonthCents: 100_000 } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /monthly limit can't be lower/);
});
