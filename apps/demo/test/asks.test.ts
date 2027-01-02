// Asking for a change from the page. The reader asks in words; their own
// assistant can write the change out, and sends it only when the reader says to; the
// business makes it with one press, or replies.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, memoryMailer, mailCodeSender, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryAccounts, OWNER } from "../src/accounts.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { sampleDoc } from "../src/draft-form.ts";

const KEY = "a-long-business-key";
const CONNECTOR_KEY = "a-connector-key-of-24-chars-or-more";
const home = mkdtempSync(join(tmpdir(), "yesdoc-asks-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });
const mark = JSON.stringify([[[10, 10], [200, 120], [400, 40]]]);

async function start(t: { after(fn: () => unknown): void }, options: { businessEmail?: string } = {}) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const accounts = options.businessEmail ? memoryAccounts() : undefined;
  await accounts?.ensure({ id: OWNER, email: options.businessEmail!, createdAt: "2026-12-01T18:00:00.000Z" });
  const clock = { t: Date.parse("2026-12-01T18:00:00Z") };
  const now = () => new Date(clock.t);
  const from = "Dayshift Studio <sign@example.com>";
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), verifyUrl: "http://yesdoc.test/check", now });
  const server: Server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, docs: memoryDocIndex(), businessKey: KEY, connectorKey: CONNECTOR_KEY, publicUrl: base, demo: false, links: { mailer, from }, accounts, now, log: () => {} });
  t.after(() => server.close());

  let business = "";
  const signedIn = await fetch(`${base}/business/signin`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ key: KEY }) });
  business = signedIn.headers.get("set-cookie")!.split(";")[0]!;

  /** A browser: it keeps the cookies it is given, and asks for pages. */
  const browser = (cookie = "") => {
    const jar = new Map<string, string>(cookie ? [cookie.split("=") as [string, string]] : []);
    const headers = () => ({ accept: "text/html", ...(jar.size ? { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") } : {}) });
    const keep = (response: Response) => {
      for (const set of response.headers.getSetCookie()) {
        const [name, value] = set.split(";")[0]!.split("=") as [string, string];
        if (/Max-Age=0/.test(set)) jar.delete(name);
        else jar.set(name, value);
      }
      return response;
    };
    return {
      jar,
      get: async (path: string) => keep(await fetch(base + path, { redirect: "manual", headers: headers() })),
      post: async (path: string, fields: Record<string, string> = {}) =>
        keep(await fetch(base + path, { method: "POST", redirect: "manual", headers: { ...headers(), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) })),
    };
  };
  const sender = browser(business);
  const send = async (doc: DocInput) => /\/business\/d\/([\w-]{22})/.exec((await sender.post("/business/new", { json: JSON.stringify(doc), send: "1" })).headers.get("location") ?? "")![1]!;

  /** An assistant: no cookies, no browser headers. */
  let nextId = 0;
  const rpc = async (method: string, params: unknown = {}, path = "/mcp/reader", headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: (nextId += 1), method, params }) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const tool = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args })).body.result;
  const postJson = async (path: string, body: unknown) => {
    const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  const lastCode = () => /^\s{4}(\d{6})$/m.exec(mailer.sent.findLast((mail) => mail.subject.includes("code"))!.text)![1]!;
  return { base, browser, sender, send, rpc, tool, postJson, service, store, clock, lastCode, mailer };
}

const doc = (): DocInput => sampleDoc("2026-12-01");
const htmlOf = async (response: Response) => (await response.text()).replace(/\s+/g, " ");

test("a new verification code keeps the clause and request without sending it", async (t) => {
  const { send, browser, service, lastCode, mailer, clock } = await start(t);
  const id = await send(doc());
  const reader = browser(), path = `/d/${id}/request`;
  const fields = { rev: "1", signer: "s1", text: "Could we move this to Saturday?", about: "photos" };
  const issue = async (extra: Record<string, string> = {}) => {
    const body = await htmlOf(await reader.post(path, { ...fields, ...extra }));
    assert.match(body, /name="about" value="photos"/);
    assert.match(body, /Could we move this to Saturday\?/);
    assert.match(body, /Send a new code/);
    return /name="challenge" value="([^"]+)"/.exec(body)![1]!;
  };
  const challenge = await issue();
  const code = lastCode();
  clock.t += 11 * 60_000;
  const expired = await reader.post(path, { ...fields, challenge, code });
  assert.equal(expired.status, 400);
  assert.match(await expired.text(), /Send a new code/);
  const fresh = await issue({ challenge, resend: "1" });
  assert.notEqual(fresh, challenge);
  assert.equal(mailer.sent.filter(m => m.subject.includes("change request code")).length, 2);
  // A resend can carry a valid code. It must still only email a code.
  const next = await issue({ challenge: fresh, code: lastCode(), resend: "1" });
  assert.equal((await service.state(id)).asks.length, 0);
  const result = await reader.post(path, { ...fields, challenge: next, code: lastCode() });
  assert.equal(result.status, 303);
  const { asks } = await service.state(id);
  assert.equal(asks.length, 1);
  assert.equal(asks[0]!.about, "photos");
  assert.equal(asks[0]!.text, fields.text);
});

test("an unavailable code email leaves the request available to retry", async (t) => {
  const { send, browser, service, mailer, lastCode } = await start(t);
  const id = await send(doc());
  const reader = browser(), path = `/d/${id}/request`;
  const fields = { rev: "1", signer: "s1", text: "Could we move this to Saturday?", about: "photos" };
  const deliver = mailer.send.bind(mailer);
  mailer.send = async () => { throw new Error("offline"); };
  const failed = await reader.post(path, fields);
  assert.equal(failed.status, 400);
  const page = await htmlOf(failed);
  assert.match(page, /Could we move this to Saturday\?/);
  assert.match(page, /name="about" value="photos"/);
  assert.doesNotMatch(page, /name="code"|>Send request</);
  assert.match(page, /Send a new code/);
  mailer.send = deliver;
  const retry = await htmlOf(await reader.post(path, { ...fields, challenge: "", resend: "1" }));
  const challenge = /name="challenge" value="([^"]+)"/.exec(retry)![1]!;
  assert.equal((await service.state(id)).asks.length, 0);
  assert.equal((await reader.post(path, { ...fields, challenge, code: lastCode() })).status, 303);
});

test("a change request needs its own code and only its verified signer can withdraw it", async (t) => {
  const { send, browser, sender, service, lastCode, mailer } = await start(t);
  const id = await send(doc());
  const sam = browser(), guest = browser();
  const path = `/d/${id}/request`;
  const fields = { rev: "1", signer: "s1", text: "Use Saturday and include the garage", about: "photos" };
  const verify = await sam.post(path, fields);
  assert.equal(verify.status, 200);
  const challenge = /name="challenge" value="([^"]+)"/.exec(await verify.text())![1]!;
  const code = lastCode();
  assert.equal(mailer.sent.at(-1)!.to, "sam@example.com");
  assert.equal((await service.state(id)).asks.length, 0);
  assert.equal((await sam.post(path, { ...fields, challenge, code, text: "Wrong text" })).status, 400);
  assert.equal((await sam.post(path, { ...fields, challenge, code })).status, 303);
  assert.equal((await service.state(id)).asks[0]?.signerId, "s1");
  assert.equal((await guest.post(path, { ...fields, challenge, code })).status, 400);
  const waiting = await htmlOf(await sam.get(`/d/${id}`));
  assert.match(waiting, /Waiting for an update/);
  assert.doesNotMatch(waiting, />Continue to sign</);
  assert.match(waiting, /Use Saturday and include the garage/);
  assert.doesNotMatch(await htmlOf(await guest.get(`/d/${id}?as=s1`)), /Use Saturday and include the garage/);
  assert.doesNotMatch(await htmlOf(await guest.get(`/d/${id}/record.json`)), /Use Saturday and include the garage/);
  const deal = await htmlOf(await sender.get(`/business/d/${id}`));
  assert.match(deal, /action="\/business\/build"[^>]*>[^]*?name="ask" value="1"[^]*?>Prepare revision/);
  const open = () => sender.post("/business/build", { from: id, ask: "1" });
  const draft = await open();
  assert.equal(draft.status, 303);
  const editor = draft.headers.get("location")!;
  assert.match(await htmlOf(await sender.get(editor)), /Use Saturday and include the garage/);
  assert.match(await htmlOf(await sender.get(`/business/d/${id}/revise?form=1&ask=1`)), /Use Saturday and include the garage/);
  assert.equal((await service.state(id)).rev, 1);
  const withdraw = { rev: "1", signer: "s1", withdraw: "1" };
  const other = await guest.post(path, withdraw);
  assert.equal(other.status, 200);
  assert.match(await other.text(), /verification code/i);
  assert.equal((await service.state(id)).asks[0]?.answered, undefined);
  assert.equal((await sam.post(path, withdraw)).status, 303);
  assert.equal((await service.state(id)).asks[0]?.answered?.how, "withdrawn");
  assert.equal((await open()).status, 409);
  assert.doesNotMatch(await htmlOf(await sender.get(editor)), /Use Saturday and include the garage/);
  assert.match(await htmlOf(await sam.get(`/d/${id}`)), />Continue to sign</);
  assert.equal((await sender.post(`/business/d/${id}/ask/1/decline`, { rev: "1" })).status, 400);
});

test("a client is told to reach the business when the email about their request fails", async (t) => {
  const businessEmail = "owner@example.com";
  const { send, browser, sender, service, lastCode, mailer, tool } = await start(t, { businessEmail });
  const id = await send(doc());
  const deliver = mailer.send.bind(mailer);
  let down = true;
  mailer.send = async (message) => {
    if (down && message.to === businessEmail) throw new Error("mail is down");
    return deliver(message);
  };
  const sam = browser();
  const ask = async (text: string, rev = "1") => {
    const fields = { rev, signer: "s1", text, about: "" };
    const first = await sam.post(`/d/${id}/request`, fields);
    if (first.status === 303) return first;
    const challenge = /name="challenge" value="([^"]+)"/.exec(await first.text())![1]!;
    return sam.post(`/d/${id}/request`, { ...fields, challenge, code: lastCode() });
  };
  const untold = /We couldn’t confirm an email to [^.]+\. Let them know directly\. Your request is already on the agreement\./;
  const asked = await ask("Can we start on Friday?");
  assert.equal(asked.status, 303);
  assert.match(await htmlOf(await sam.get(asked.headers.get("location")!.split("#")[0]!)), untold);
  // It is kept with the agreement, not only in the address the client landed on.
  const again = await htmlOf(await sam.get(`/d/${id}`));
  assert.match(again, untold);
  assert.doesNotMatch(again, /can review your request now/);
  assert.match(await htmlOf(await sender.get(`/business/d/${id}`)), /We couldn’t confirm the email to you about this request/);
  assert.doesNotMatch(await htmlOf(await browser().get(`/d/${id}?untold=1`)), untold, "only the signer who asked is told");

  // The next one gets through, and says so.
  assert.equal((await sam.post(`/d/${id}/request`, { rev: "1", signer: "s1", withdraw: "1" })).status, 303);
  down = false;
  await ask("Can we start on Monday?");
  assert.equal(mailer.sent.at(-1)!.to, businessEmail);
  const told = await htmlOf(await sam.get(`/d/${id}`));
  assert.match(told, /can review your request now/);
  assert.doesNotMatch(told, untold);

  // The client's assistant hears it too, on the send and on a retry of it.
  const request = { link: `/d/${id}`, text: "Is GST on top?", requestId: "retry-me" };
  down = true;
  for (const result of [await tool("ask_sender", request), await tool("ask_sender", request)]) {
    assert.equal(result.structuredContent.sent, true);
    assert.equal(result.structuredContent.senderEmailed, false);
    assert.match(result.content[0].text, /Tell your person to let them know directly/);
  }
  assert.equal((await service.state(id)).asks.filter((one) => !one.signerId).length, 1);
  down = false;
  const fine = await tool("ask_sender", { ...request, text: "And the deposit?", requestId: "another" });
  assert.equal(fine.structuredContent.senderEmailed, undefined);
});

test("the signer sees a reviewed revision on the original link without publishing the private request", async (t) => {
  const { service, send, browser, sender, lastCode, tool } = await start(t);
  const id = await send(doc());
  const reader = browser();
  const link = `/d/${id}`;
  const wanted = (await tool("read_agreement", { link })).structuredContent.agreement.document;
  wanted.parts.find((p: any) => p.id === "marketing").items.find((item: any) => item.id === "photos").unitCents = 30000;
  const text = "Could you match my other quote?";
  const written = await tool("write_out_change", { link, text, wanted });
  const digest = new URL(written.structuredContent.link).searchParams.get("wanted")!;
  const fields = { signer: "s1", rev: "1", wanted: digest, text };
  const verification = await reader.post(link + "/request", fields);
  const challenge = /name="challenge" value="([^"]+)"/.exec(await verification.text())![1]!;
  assert.equal((await reader.post(link + "/request", { ...fields, challenge, code: lastCode() })).status, 303);
  const review = await htmlOf(await sender.get(`/business/d/${id}`));
  assert.match(review, /Review &amp; approve/);
  assert.match(review, /is now \$300\.00, was \$450\.00/);
  const accept = (rev: string) => sender.post(`/business/d/${id}/ask/1/accept`, { rev });
  assert.equal((await accept("2")).status, 400);
  assert.equal((await service.state(id)).rev, 1);
  assert.equal((await accept("1")).status, 303);
  assert.equal((await service.state(id)).asks[0]?.answered?.how, "revised");
  assert.match(await htmlOf(await reader.get(link)), /Review the revised terms/);
  assert.doesNotMatch(await htmlOf(await browser().get(link)), /match my other quote/);
  assert.equal((await accept("1")).status, 400);
});

test("a signer waiting on a change cannot hide a second signer's code on a shared device", async (t) => {
  const { send, browser, lastCode, service, sender } = await start(t);
  const proposal = doc();
  proposal.signers.push({ id: "s2", name: "Chris", email: "chris@example.com" });
  const id = await send(proposal);
  const reader = browser();
  const path = `/d/${id}`;
  const fields = { rev: "1", signer: "s1", text: "Move the start to Saturday." };
  const verify = await reader.post(path + "/request", fields);
  const challenge = /name="challenge" value="([^"]+)"/.exec(await verify.text())![1]!;
  assert.equal((await reader.post(path + "/request", { ...fields, challenge, code: lastCode() })).status, 303);
  await service.freeze(id, 1, { group: { Package: "pkg-premium" }, choice: { "open-house": "no" }, field: { "list-date": "2026-12-10", keys: 2 }, ack: { "ack-costs": true } });
  const code = await reader.post(path + "/code", { signer: "s2", n: "1" });
  const page = await htmlOf(await reader.get(code.headers.get("location")!));
  assert.match(page, /id="sign-form"/);
  assert.doesNotMatch(page, /Move the start to Saturday/);
  assert.equal((await sender.post(`/business/d/${id}/ask/1/decline`, { rev: "1" })).status, 303);
  const changed = { ...proposal, title: "Listing and photos" };
  await service.revise(id, changed, "Revised title");
  assert.doesNotMatch(await htmlOf(await reader.get(path)), /declined the change|The terms are unchanged/);
});

test("replacing a signer as a reply is saved never forwards that request to a new address", async (t) => {
  for (const action of ["reply", "decline"]) {
    const { service, mailer, sender, send } = await start(t);
    const id = await send(doc());
    await service.ask(id, { text: "Move the appointment to Saturday", signerId: "s1", baseRev: 1 });
    // Emulate a second sender tab committing after the answer and before
    // the provider call. The replacement has the same on-form signer id.
    const reply = service.replyToAsk.bind(service);
    service.replyToAsk = async (...args) => {
      await reply(...args);
      const next = doc();
      next.signers[0]!.email = "replacement@example.test";
      await service.revise(id, next, "Changed recipient");
    };
    const count = mailer.sent.length;
    const saved = await sender.post(`/business/d/${id}/ask/1/${action}`, { rev: "1", note: "We are closed on Saturday." });
    assert.equal(saved.status, 303);
    assert.equal((await service.state(id)).rev, 2);
    assert.equal((await service.state(id)).asks[0]?.answered?.how, action === "reply" ? "replied" : "declined");
    assert.equal(mailer.sent.length, count, `${action} should stay on record without sending to a changed list`);
    assert.match(saved.headers.get("location")!, /-unmailed/);
  }
});

test("a shared reply rechecks the recipients between deliveries", async (t) => {
  const { service, mailer, sender, send } = await start(t);
  const original = doc();
  original.signers.push({ id: "s2", name: "Second reader", email: "second@example.test" });
  const id = await send(original);
  await service.ask(id, { text: "Are weekends available?", baseRev: 1 });
  const sent = mailer.sent.length;
  const deliver = mailer.send.bind(mailer);
  mailer.send = async (message) => {
    await deliver(message);
    if (mailer.sent.length === sent + 1) await service.revise(id, doc(), "One recipient now");
  };
  const saved = await sender.post(`/business/d/${id}/ask/1/reply`, { rev: "1", note: "Only Sundays." });
  assert.equal(saved.status, 303);
  assert.match(saved.headers.get("location")!, /replied-unmailed/);
  assert.equal(mailer.sent.length, sent + 1);
  assert.equal(mailer.sent.at(-1)?.to, original.signers[0]!.email);
  assert.equal((await service.state(id)).rev, 2);
});

test("the reader asks in words; the business replies, and the reader sees the answer", async (t) => {
  const { send, browser, sender, mailer } = await start(t);
  const id = await send(doc());
  const reader = browser();
  const page = await htmlOf(await reader.get(`/d/${id}`));
  assert.match(page, /<summary>Request a change<\/summary>/);

  const empty = await reader.post(`/d/${id}/ask`, { text: " " });
  assert.equal(empty.status, 400);
  assert.match(await htmlOf(empty), /Say in words what you would like changed/);

  const asked = await reader.post(`/d/${id}/ask`, { text: "Could the photos be done on a weekend?", about: "photos" });
  assert.equal(asked.status, 303);
  assert.match(asked.headers.get("location")!, /asked=1/);
  const after = await htmlOf(await reader.get(asked.headers.get("location")!));
  assert.match(after, /On “Professional photography”:<\/span> Could the photos be done on a weekend\?/);
  assert.match(after, /Waiting for Dana/);

  const mine = await htmlOf(await sender.get(`/business/d/${id}`));
  assert.match(mine, /Sam Rivera asks for a change/);
  assert.match(mine, /In words only/);
  assert.doesNotMatch(mine, /Make this change/);

  const mails = mailer.sent.length;
  assert.equal((await sender.post(`/business/d/${id}/ask/1/reply`, { note: "Yes, Saturday morning works." })).status, 303);
  // The client is emailed the reply once, with the link back to it.
  assert.equal(mailer.sent.length, mails + 1);
  const told = mailer.sent.at(-1)!;
  assert.match(told.subject, /answered your question/);
  assert.match(told.text, /Yes, Saturday morning works\./);
  assert.match(told.text, new RegExp(`/d/${id}`));
  assert.match(await htmlOf(await reader.get(`/d/${id}`)), /replied .*:<\/span> Yes, Saturday morning works\./);
  assert.equal((await sender.post(`/business/d/${id}/ask/1/reply`, { note: "Again" })).status, 400);
});

test("the reader's assistant writes a change out; within the room it is a link with answers, outside it the reader sends it and the business makes it", async (t) => {
  const { send, browser, sender, tool, service } = await start(t);
  const id = await send(doc());
  const reader = browser();
  const read = await tool("read_agreement", { link: `/d/${id}` });
  assert.ok(read.structuredContent.writeOutAChange);
  const agreement = read.structuredContent.agreement.document;

  // Inside the room: premium package and three rooms of staging.
  const roomy = structuredClone(agreement);
  const lines = roomy.parts.find((part: any) => part.id === "marketing").items;
  lines.find((item: any) => item.id === "pkg-standard").on = false;
  lines.find((item: any) => item.id === "pkg-premium").on = true;
  Object.assign(lines.find((item: any) => item.id === "staging"), { on: true, qty: 3 });
  const fits = await tool("write_out_change", { link: `/d/${id}`, text: "Premium, and stage three rooms.", wanted: roomy });
  assert.equal(fits.isError, undefined, fits.content[0].text);
  assert.equal(fits.structuredContent.fits, true);
  const link = new URL(fits.structuredContent.link);
  assert.equal(link.searchParams.get("group.Package"), "pkg-premium");
  assert.equal(link.searchParams.get("on.staging"), "1");
  assert.equal(link.searchParams.get("qty.staging"), "3");
  assert.equal((await service.state(id)).asks.length, 0);
  const applied = await htmlOf(await reader.get(link.pathname + link.search));
  assert.match(applied, /value="pkg-premium" checked/);

  // Outside it: cheaper photos. Nothing is asked until the reader presses Ask.
  const cheaper = structuredClone(agreement);
  cheaper.parts.find((part: any) => part.id === "marketing").items.find((item: any) => item.id === "photos").unitCents = 30000;
  const changed = await tool("write_out_change", { link: `/d/${id}`, text: "Could photography be $300?", about: "photos", wanted: cheaper });
  assert.equal(changed.structuredContent.fits, false);
  assert.deepEqual(changed.structuredContent.outside, ['"Professional photography" is now $300.00, was $450.00.']);
  assert.equal((await service.state(id)).asks.length, 0);
  const review = new URL(changed.structuredContent.link);
  const reviewPage = await htmlOf(await reader.get(review.pathname + review.search));
  assert.match(reviewPage, /Ask Dana Okafor Realty for this change\?|Ask .* for this change\?/);
  assert.match(reviewPage, /is now \$300\.00, was \$450\.00/);
  const sha = review.searchParams.get("wanted")!;
  assert.equal((await reader.post(`/d/${id}/ask`, { text: "Could photography be $300?", about: "photos", wanted: sha })).status, 303);

  // A changed party is refused, and a made-up hash is gone.
  const other = { ...structuredClone(agreement), to: { name: "Someone else" } };
  assert.equal((await tool("write_out_change", { link: `/d/${id}`, text: "Me", wanted: other })).isError, true);
  assert.equal((await reader.get(`/d/${id}/ask?wanted=${"0".repeat(64)}&text=x`)).status, 400);

  // The business sees what would change and makes it with one press: revision 2, ask answered.
  const mine = await htmlOf(await sender.get(`/business/d/${id}`));
  assert.match(mine, /What would change, as they wrote it out/);
  assert.equal((await sender.post(`/business/d/${id}/ask/1/accept`)).status, 303);
  const state = await service.state(id);
  assert.deepEqual([state.rev, state.asks[0]?.answered?.how], [2, "revised"]);
  assert.match(await htmlOf(await reader.get(`/d/${id}`)), /made this change/);
  const data = await tool("read_agreement", { link: `/d/${id}` });
  assert.deepEqual(data.structuredContent.yourPersonAsked[0].answer, { madeInRevision: 2 });
});

test("when the reader says send it, their assistant sends the ask from the chat, with no page to open", async (t) => {
  const { send, sender, tool, service } = await start(t);
  const id = await send(doc());
  const read = await tool("read_agreement", { link: `/d/${id}` });
  assert.ok(read.structuredContent.askTheSender);

  // Assistants hand back what read_agreement gave them: the whole `agreement`, with the document inside, sometimes as text.
  const wrapped = structuredClone(read.structuredContent.agreement);
  wrapped.document.parts.push({ kind: "text", id: "cancelling", text: "If either of us cancels more than 7 days before, the deposit is refunded in full." });
  const written = await tool("write_out_change", { link: `/d/${id}`, text: "Could we add a cancellation clause?", wanted: JSON.stringify(wrapped) });
  assert.equal(written.isError, undefined, written.content[0].text);
  assert.equal(written.structuredContent.fits, false);
  assert.match(written.structuredContent.change, /^[0-9a-f]{64}$/);
  assert.equal((await service.state(id)).asks.length, 0);

  // Just the parts, with who it is from and to left out, is the same change.
  const partsOnly = { title: wrapped.document.title, parts: wrapped.document.parts };
  const same = await tool("write_out_change", { link: `/d/${id}`, text: "Could we add a cancellation clause?", wanted: partsOnly });
  assert.equal(same.structuredContent.change, written.structuredContent.change, same.content[0].text);

  // Only the one part reworded, the rest left out, is that part changed: not the rest of the agreement taken away.
  const whole = structuredClone(read.structuredContent.agreement.document);
  const at = whole.parts.findIndex((part: { kind: string }) => part.kind === "text" || part.kind === "acknowledge");
  assert.ok(at >= 0 && whole.parts.length >= 2);
  whole.parts[at] = { ...whole.parts[at], text: "Reworded by the reader's assistant." };
  const full = await tool("write_out_change", { link: `/d/${id}`, text: "Could this read differently?", wanted: whole });
  const one = await tool("write_out_change", { link: `/d/${id}`, text: "Could this read differently?", wanted: { parts: [whole.parts[at]] } });
  assert.equal(one.structuredContent.change, full.structuredContent.change, one.content[0].text);
  assert.equal(one.structuredContent.outside.length, 1);
  assert.deepEqual(one.structuredContent.request.pair, {
    before: read.structuredContent.agreement.document.parts[at].text, after: whole.parts[at].text,
  });

  // The reader said "send it": the assistant sends it, and the business can make it with one press.
  const sent = await tool("ask_sender", { link: `/d/${id}`, text: "Could we add a cancellation clause? Also, what is your overtime rate?", change: written.structuredContent.change });
  assert.equal(sent.isError, undefined, sent.content[0].text);
  assert.deepEqual([sent.structuredContent.sent, sent.structuredContent.withChange], [true, true]);
  const asks = (await service.state(id)).asks;
  assert.equal(asks.length, 1);
  assert.equal(asks[0]!.draft, written.structuredContent.change);
  assert.match(await htmlOf(await sender.get(`/business/d/${id}`)), /What would change, as they wrote it out/);

  // A question alone goes as words.
  const question = await tool("ask_sender", { link: `/d/${id}`, text: "Does GST apply on top?" });
  assert.equal(question.structuredContent.withChange, false);
  assert.equal((await service.state(id)).asks.length, 2);

  // Nothing goes for an empty ask, a made-up change, or a change that is only the reader's own choices.
  assert.equal((await tool("ask_sender", { link: `/d/${id}`, text: " " })).isError, true);
  assert.equal((await tool("ask_sender", { link: `/d/${id}`, text: "x", change: "0".repeat(64) })).isError, true);
  const own = structuredClone(read.structuredContent.agreement.document);
  Object.assign(own.parts.find((part: any) => part.id === "marketing").items.find((item: any) => item.id === "staging"), { on: true, qty: 2 });
  const mine = await tool("ask_sender", { link: `/d/${id}`, text: "Staging for two rooms", wanted: own });
  assert.equal(mine.isError, true);
  assert.match(mine.content[0].text, /try_answers/);
  assert.equal((await service.state(id)).asks.length, 2);
});

test("on the live page, a part shown only when something is picked is hidden and switched off until it is, and packages sit side by side", async (t) => {
  const { send, browser } = await start(t);
  const id = await send(doc());
  const reader = browser();
  let page = await htmlOf(await reader.get(`/d/${id}`));
  assert.match(page, /<div class="when" id="w-open-house-plan" hidden><fieldset class="when-box" disabled>/);
  assert.match(page, /class="item group compare"/);
  assert.match(page, /<li>Walk-through video<\/li>/);
  page = await htmlOf(await reader.get(`/d/${id}?picked=1&group.Package=pkg-premium&choice.open-house=yes`));
  assert.match(page, /<div class="when" id="w-open-house-plan" ><fieldset class="when-box" >/);
  assert.match(page, /I&#39;ll put up signs on the Thursday before/);
});

test("a question to the sender from a part's + stays beside that part, with their answer when it comes", async (t) => {
  const { send, browser, sender } = await start(t);
  const id = await send(doc());
  const reader = browser();
  const asked = await reader.post(`/d/${id}/ask-here`, { to: "sender:marketing", "q.marketing": "Can the photos be on a Saturday?" });
  assert.equal(asked.status, 303);
  assert.match(asked.headers.get("location")!, /#ask-marketing$/);
  // One asked about a line, as an agent would, sits beside the part that holds it.
  await reader.post(`/d/${id}/ask`, { text: "Is staging insured?", about: "staging" });
  const page = await htmlOf(await reader.get(`/d/${id}`));
  const beside = page.slice(page.indexOf('id="ask-marketing"')).slice(0, 6000);
  assert.match(beside, /You asked .*Can the photos be on a Saturday\?.*Waiting for/);
  assert.match(beside, /Is staging insured\?/);
  assert.doesNotMatch(page, /For agents:.*Only share/);
  assert.equal((await sender.post(`/business/d/${id}/ask/1/reply`, { note: "Saturday works." })).status, 303);
  const answered = await htmlOf(await reader.get(`/d/${id}`));
  assert.match(answered.slice(answered.indexOf('id="ask-marketing"')).slice(0, 6000), /Saturday works\./);
});

test("ask retries keep the original approval separate from new requests and other readers", async t => {
  const { send, tool, rpc, service, store } = await start(t);
  const id = await send(doc());
  const args = { link: `/d/${id}`, text: "What is included?", requestId: "approved-question-1" };
  const replies = await Promise.all([tool("ask_sender", args), tool("ask_sender", args)]);
  assert.deepEqual(replies.map(reply => reply.structuredContent.ask), [1, 1]);
  assert.equal(replies.filter(reply => reply.structuredContent.replayed).length, 1);
  assert.equal((await tool("ask_sender", { ...args, text: "Change the price" })).isError, true);
  assert.equal((await tool("ask_sender", { ...args, requestId: "" })).isError, true);
  assert.equal((await tool("ask_sender", { ...args, requestId: "approved-question-2" })).structuredContent.ask, 2);
  const other = await rpc("tools/call", { name: "ask_sender", arguments: args }, "/mcp", { authorization: `Bearer ${CONNECTOR_KEY}` });
  assert.equal(other.body.result.structuredContent.ask, 3);
  assert.equal((await service.state(id)).asks.length, 3);
  assert.ok(!JSON.stringify(await store.readLog(id)).includes(args.requestId));
});

test("the business's agent sees what clients asked and answers on the person's word: in words, or by making the written-out change", async (t) => {
  const { send, tool, rpc, service, browser } = await start(t);
  const id = await send(doc());
  const business = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args }, "/mcp", { authorization: `Bearer ${CONNECTOR_KEY}` })).body.result;

  // The client asks a question in words, and their agent sends a written-out change.
  await tool("ask_sender", { link: `/d/${id}`, text: "Does GST apply on top?" });
  const read = await tool("read_agreement", { link: `/d/${id}` });
  const cheaper = structuredClone(read.structuredContent.agreement.document);
  cheaper.parts.find((part: any) => part.id === "marketing").items.find((item: any) => item.id === "photos").unitCents = 40000;
  const written = await tool("write_out_change", { link: `/d/${id}`, text: "Could photography be $400?", about: "photos", wanted: cheaper });
  const request = { link: `/d/${id}`, text: "Could photography be $400?", change: written.structuredContent.change, requestId: "change-1" };
  await tool("ask_sender", request);

  // The business's agent finds them without being told where to look.
  const listed = await business("list_documents");
  const row = listed.structuredContent.documents.find((one: any) => one.documentId === id);
  assert.equal(row.asksWaiting, 2);
  assert.match(listed.structuredContent.note, /answer_ask/);
  const got = await business("get_document", { documentId: id });
  const asks = got.structuredContent.readerAsks.asks;
  assert.deepEqual(asks.map((ask: any) => ask.ask), [1, 2]);
  assert.deepEqual(asks[1].writtenOut, ['"Professional photography" is now $400.00, was $450.00.']);

  // Both or neither is refused; a question has no change to make.
  assert.equal((await business("answer_ask", { documentId: id, ask: 1 })).isError, true);
  assert.match((await business("answer_ask", { documentId: id, ask: 1, makeTheChange: true })).content[0].text, /words only/);

  // The person said what to answer: a reply in words, shown to the client, the agreement unchanged.
  const replied = await business("answer_ask", { documentId: id, ask: 1, reply: "Yes, GST is added at 5%." });
  assert.equal(replied.isError, undefined, replied.content[0].text);
  assert.equal(replied.structuredContent.did, "replied");
  assert.equal((await service.state(id)).rev, 1);
  assert.match((await (await browser().get(`/d/${id}`)).text()).replace(/\s+/g, " "), /Yes, GST is added at 5%\./);

  // And the change as the client wrote it: revision 2, and the record says the business's agent made it.
  const made = await business("answer_ask", { documentId: id, ask: 2, makeTheChange: true });
  assert.equal(made.isError, undefined, made.content[0].text);
  assert.equal(made.structuredContent.did, "revised");
  const state = await service.state(id);
  assert.deepEqual([state.rev, state.asks[1]?.answered?.how], [2, "revised"]);
  const retry = await tool("ask_sender", request);
  assert.equal(retry.structuredContent.replayed, true);
  assert.equal(retry.structuredContent.ask, 2);
  assert.equal(retry.structuredContent.waiting, 0);
  assert.equal((await business("answer_ask", { documentId: id, ask: 2, reply: "Again" })).isError, true);
  const record = await (await browser().get(`/d/${id}/record.json`)).json() as any;
  assert.ok(JSON.stringify(record).includes('"agent"'), "the record names the agent's step");
  assert.equal((await business("list_documents")).structuredContent.documents.find((one: any) => one.documentId === id).asksWaiting, undefined);
});

async function signedBooking(t: Parameters<typeof start>[0]) {
  const { service, rpc, tool, mailer, send, browser } = await start(t);
  const business = async (name: string, args: unknown = {}) => (await rpc("tools/call", { name, arguments: args }, "/mcp", { authorization: `Bearer ${CONNECTOR_KEY}` })).body.result;
  const booking: DocInput = {
    ...doc(),
    parts: [
      { kind: "lines", id: "work", items: [{ id: "shoot", text: "Shoot", qty: 1, unitCents: 200000 }] },
      { kind: "schedule", id: "payments", steps: [{ id: "deposit", text: "Deposit", percent: 5000, due: { afterSigning: 0 } }, { id: "balance", text: "Balance", rest: true, due: { afterSigning: 30 } }] },
    ],
  };
  const id = await send(booking);
  await service.freeze(id, (await service.state(id)).rev, {});
  const request = await service.requestCode(id, 1);
  const code = /\b(\d{6})\b/.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(id, { challengeId: request.challengeId, code, typedName: booking.signers[0]!.name, mark: [[[10, 10], [200, 120]]], agree: true });

  return { id, business, tool, mailer, service, browser };
}

test("a signed agreement with a new proposal keeps it distinct from an accepted revision", async t => {
  const { id, service, tool } = await signedBooking(t);
  const { doc: current } = await service.doc(id);
  const { r } = await service.ask(id, { text: "Could we add a second shoot?", about: "shoot" });
  const changed = { ...current, parts: [...current.parts, { kind: "text" as const, id: "second", text: "Includes one more shoot." }] };
  await service.proposeChange(id, changed, "Second session proposed.", r);
  const read = (await tool("read_agreement", { link: "/d/" + id })).structuredContent;
  assert.deepEqual(read.yourPersonAsked[0].answer, { proposedInRevision: 2 });
  assert.equal(read.view.review.comments, undefined);
  assert.deepEqual(read.view.review.updated, ["second"]);
  assert.equal((await service.state(id)).signed?.n, 1);
});

test("shared clause replies follow the exact part and revision and never include a private signer request", async t => {
  const { send, service, tool } = await start(t);
  const agreement: DocInput = { ...doc(), parts: [
    { kind: "text", id: "reschedule", text: "Give us 48 hours’ notice." },
    { kind: "text", id: "date", text: "Give us 48 hours’ notice." },
  ] };
  const id = await send(agreement);
  const read = async () => (await tool("read_agreement", { link: "/d/" + id })).structuredContent;
  await service.ask(id, { text: "Private request.", signerId: "s1", about: "reschedule" });
  const { r } = await service.ask(id, { text: "Does Saturday count?", about: "reschedule" });
  const pending = await read();
  assert.deepEqual(pending.view.review.comments, [{ at: "reschedule", question: "Does Saturday count?" }]);
  assert.doesNotMatch(JSON.stringify(pending), /Private request/);
  await service.replyToAsk(id, r, "Yes, weekends count.");
  const replied = await read();
  assert.deepEqual(replied.view.review.comments, [{ at: "reschedule", question: "Does Saturday count?", reply: "Yes, weekends count." }]);
  await service.revise(id, { ...agreement, date: "2026-12-03", parts: [
    agreement.parts[1]!, { kind: "text", id: "reschedule", text: "Give us 24 hours’ notice." },
  ] }, "Updated date and notice period.");
  const latest = await read();
  assert.deepEqual(latest.view.review.updated, ["reschedule"]);
  assert.equal(latest.view.review.comments, undefined);
  assert.doesNotMatch(JSON.stringify(latest.view), /Private request|Saturday count/);
  assert.equal((await service.state(id)).asks[0]?.answered?.how, "superseded");
});

test("a lost connector reply cannot duplicate partial payments or refunds, and new confirmations can record equal amounts", async t => {
  const { id, business, service, mailer, browser } = await signedBooking(t);
  const read = async () => (await business("get_document", { documentId: id })).structuredContent.paymentRevision;
  const record = (args: Record<string, unknown>) => business("record_payment", { documentId: id, step: "deposit", method: "cash", amountCents: 1000, ...args });
  const count = mailer.sent.length;
  const oldClient = await record({});
  assert.equal(oldClient.isError, true);
  assert.match(oldClient.content[0].text, /get_document.*paymentRevision/);
  let revision = await read();
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(await (await browser().get(`/d/${id}/doc.json`)).text(), /paymentRevision/);
  for (const invalid of [{ amountCents: "10" }, { refund: "true" }]) {
    assert.equal((await record({ paymentRevision: revision, ...invalid })).isError, true);
  }
  for (const refund of [false, false, true]) {
    const approved = { paymentRevision: revision, refund };
    assert.equal((await record(approved)).isError, undefined);
    const repeated = await record(approved);
    assert.equal(repeated.isError, true);
    assert.match(repeated.content[0].text, /get_document.*confirm/i);
    const next = await read();
    assert.notEqual(next, revision);
    revision = next;
  }
  assert.equal(mailer.sent.length, count + 3);
  assert.deepEqual((await service.state(id)).stepPayments.map(p => [p.kind, p.amountCents]),
    [["payment", 1000], ["payment", 1000], ["refund", 1000]]);
});

test("the business's agent records an e-Transfer on a payment line, on the person's word, and both agents read the line as paid and who vouches for it", async t => {
  const { id, business, tool, mailer } = await signedBooking(t);
  const { paymentRevision } = (await business("get_document", { documentId: id })).structuredContent;
  assert.equal((await business("record_payment", { documentId: id, paymentRevision, step: "deposit", method: "venmo" })).isError, true);
  assert.equal((await business("record_payment", { documentId: id, paymentRevision, step: "deposit", method: "trust" })).isError, true);
  const done = await business("record_payment", { documentId: id, paymentRevision, step: "deposit", method: "e-transfer", reference: "CA77" });
  assert.equal(done.isError, undefined, done.content[0].text);
  assert.match(done.content[0].text, /Paid 2026-12-01 by e-Transfer, recorded by /);
  assert.match(done.content[0].text, /The mail service accepted the notice\. Sealed receipt/);
  assert.match(mailer.sent.at(-1)!.text, /recorded your e-Transfer of /);

  const got = await business("get_document", { documentId: id });
  const deposit = got.structuredContent.schedule.steps.find((one: any) => one.id === "deposit");
  assert.deepEqual([deposit.status, deposit.payments[0].vouchedBy, deposit.payments[0].reference], ["paid", "business", "CA77"]);
  const read = await tool("read_agreement", { link: `/d/${id}` });
  assert.match(JSON.stringify(read.structuredContent), /recorded by/);
  assert.doesNotMatch(JSON.stringify(read), /paymentRevision/);
});
