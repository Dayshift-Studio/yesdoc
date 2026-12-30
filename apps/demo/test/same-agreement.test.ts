// The same agreement in three places: the page the signer reads and signs,
// the card drawn in their chat, and the PDF printout that is sealed. Each
// must say the same thing: every part shown, each answer, each amount, and
// the totals. A difference here means someone signs words they didn't see.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, memoryMailer, mailCodeSender, money, refundSays, SigningService, SqliteStore, type DocInput, type FrozenDoc } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { longDate } from "../src/views.ts";
import { memoryDocIndex } from "../src/docs.ts";

const KEY = "a-long-business-key";
const home = mkdtempSync(join(tmpdir(), "yesdoc-same-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const now = () => new Date("2026-12-05T18:00:00Z");
  const from = "YesDoc <sign@example.com>";
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), verifyUrl: "http://yesdoc.test/check", now });
  const server: Server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const app = createApp({ service, store, docs: memoryDocIndex(), businessKey: KEY, connectorKey: "a-connector-key-of-24-chars-or-more", publicUrl: base, demo: false, links: { mailer, from }, now, log: () => {} });
  t.after(() => server.close());
  const signedIn = await fetch(`${base}/business/signin`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ key: KEY }) });
  const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  const send = async (doc: DocInput) => {
    const sent = await fetch(`${base}/business/new`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ json: JSON.stringify(doc), send: "1" }) });
    return /\/business\/d\/([\w-]{22})/.exec(sent.headers.get("location") ?? "")![1]!;
  };
  const post = (path: string, fields: Record<string, string>) =>
    fetch(base + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  let nextId = 0;
  const tool = async (name: string, args: unknown) => {
    const response = await fetch(`${base}/mcp/reader`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: (nextId += 1), method: "tools/call", params: { name, arguments: args } }) });
    return ((await response.json()) as any).result;
  };
  return { base, send, post, tool, service, mailer };
}

/** A deal that uses every kind of part a signer answers or reads. */
const deal = (): DocInput => ({
  yesdoc: 1,
  title: "Website refresh for Harbour Yoga",
  from: { name: "Fieldnote Studio", email: "hello@fieldnote.example" },
  to: { name: "Harbour Yoga" },
  date: "2026-12-05",
  currency: "CAD",
  tax: { bps: 500, label: "GST" },
  parts: [
    { kind: "text", id: "intro", text: "Thanks for the call on Tuesday. Pick the package that suits you." },
    { kind: "heading", id: "h-work", text: "The work" },
    {
      kind: "lines",
      id: "price",
      title: "Packages",
      items: [
        { id: "simple", text: "Simple refresh", qty: 1, unitCents: 240000, kind: "choice", group: "Package", on: true, features: ["New homepage", "Class schedule page"] },
        { id: "full", text: "Full rebuild", qty: 1, unitCents: 580000, kind: "choice", group: "Package", features: ["Everything in Simple refresh", "Online class booking"] },
        { id: "copy", text: "Copywriting", qty: 1, unitCents: 60000, kind: "optional" },
        { id: "photos", text: "Photo session", qty: 1, unit: "hours", unitCents: 15000, kind: "optional", on: true, qtyRange: { min: 1, max: 4 } },
        { id: "hosting", text: "First year of hosting", qty: 1, unitCents: 24000 },
      ],
    },
    { kind: "choice", id: "logins", ask: "Who should get access to the site's admin?", options: [{ id: "me", text: "Just me" }, { id: "team", text: "Me and my front-desk team" }] },
    { kind: "text", id: "team-note", text: "I'll set up a login for each person on the front desk.", when: { choice: "logins", is: "team" } },
    { kind: "text", id: "solo-note", text: "Only you will have a login to the site.", when: { choice: "logins", is: "me" } },
    { kind: "text", id: "copy-note", text: "Copy is written after one interview with you.", when: { line: "copy" } },
    { kind: "field", id: "launch", ask: "When would you like the new site live?", type: "date", min: "2026-12-15" },
    { kind: "field", id: "rooms", ask: "How many studios do you run classes in?", type: "number", min: 1, max: 9 },
    { kind: "field", id: "keep", ask: "Anything on the old site to keep?", type: "text", required: false },
    { kind: "schedule", id: "pay", title: "Payments", steps: [
      { id: "pay-deposit", text: "Deposit", percent: 3000, due: { afterSigning: 0 } },
      { id: "pay-balance", text: "Balance, at launch", rest: true, due: { field: "launch", days: 0 } },
    ] },
    { kind: "ladder", id: "cancel", title: "Cancelling", from: "launch", rungs: [{ id: "c30", before: 30, percent: 100 }, { id: "c0", before: 0, percent: 0 }] },
    { kind: "term", id: "care", title: "Care plan", months: 12, renews: true, noticeDays: 30 },
    { kind: "notice", id: "rights", text: "You own the site and its content once the balance is paid." },
    { kind: "acknowledge", id: "ack-content", text: "I'll send photos and class details within a week of signing." },
  ],
  signers: [{ id: "s1", name: "Ana Harbour", email: "ana@harbour.example" }],
});

const answers = {
  group: { Package: "full" },
  on: { copy: true },
  qty: { photos: 3 },
  choice: { logins: "team" },
  field: { launch: "2027-03-01", rooms: 2, keep: "The teacher bios." },
};
/** The same answers as the page's form takes them. */
const formAnswers = {
  picked: "1",
  rev: "1",
  "group.Package": "full",
  "on.copy": "1",
  "on.photos": "1",
  "qty.photos": "3",
  "choice.logins": "team",
  "field.launch": "2027-03-01",
  "field.rooms": "2",
  "field.keep": "The teacher bios.",
  "ack.ack-content": "1",
};

/** Everything a signer must see, worked out from the version that is signed. */
function mustSay(frozen: FrozenDoc): string[] {
  const cash = (cents: number) => money(cents, frozen.currency);
  const out = [frozen.title, frozen.from.name];
  for (const part of frozen.parts) {
    switch (part.kind) {
      case "heading":
      case "text":
      case "notice":
      case "acknowledge":
        out.push(...part.text.split(/\n\s*\n/));
        break;
      case "lines":
        for (const line of part.lines) out.push(line.text, cash(line.cents), ...(line.features ?? []));
        for (const left of part.left) out.push(left.text);
        break;
      case "choice":
        out.push(part.ask, part.picked.text);
        break;
      case "field":
        out.push(part.ask, ...(part.value === undefined ? [] : [part.type === "date" ? longDate(String(part.value)) : String(part.value)]));
        break;
      case "schedule":
        for (const step of part.steps) out.push(step.text, ...(step.cents === undefined ? [] : [cash(step.cents)]), ...(step.date ? [longDate(step.date)] : []));
        break;
      case "ladder":
        for (const rung of part.rungs) out.push(rung.span, refundSays(rung.percent), ...(rung.until ? [longDate(rung.until)] : []));
        break;
      case "term":
        out.push(part.title ?? "Term");
        break;
    }
  }
  out.push(cash(frozen.subtotalCents), cash(frozen.taxCents), cash(frozen.totalCents));
  return out;
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The page as a person reads it: its words, without markup. */
const pageWords = (page: string) =>
  flat(
    page
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&#x27;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
  );

/** The card as the host draws it: every string in the view it is given, links and parts it hides aside. */
const cardWords = (view: { parts: { hidden?: true }[] }): string => {
  const strings = (value: unknown, key = ""): string[] =>
    typeof value === "string" ? (/url$|^link$/i.test(key) ? [] : [value]) : typeof value === "number" ? [String(value)] : Array.isArray(value) ? value.flatMap((one) => strings(one)) : value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => strings(v, k)) : [];
  // The card writes each day out as it draws it.
  return flat(strings({ ...view, parts: view.parts.filter((part) => !part.hidden) }).join(" ")).replace(/\b\d{4}-\d\d-\d\d\b/g, longDate);
};

/** The PDF's words in the order they are drawn: a line that wraps reads on. */
async function pdfWords(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  const words: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items) if ("str" in item) words.push(item.str);
  }
  return flat(words.join(" "));
}

test("the page, the chat card and the PDF show the same agreement", async (t) => {
  const { send, post, tool, base, service } = await start(t);
  const docId = await send(deal());
  const card = (await tool("try_answers", { link: `${base}/d/${docId}`, answers })).structuredContent.view;
  assert.equal((await post(`/d/${docId}/freeze`, formAnswers)).status, 303);
  const frozen = await service.version(docId, 1);
  const page = pageWords(await (await fetch(`${base}/d/${docId}`)).text());
  const pdf = await pdfWords(new Uint8Array(await (await fetch(`${base}/d/${docId}/v/1.pdf`)).arrayBuffer()));
  const shown = { page, card: cardWords(card), pdf };

  const facts = mustSay(frozen);
  assert.ok(facts.length > 40, "the deal uses every kind of part");
  for (const [where, words] of Object.entries(shown)) {
    const missing = facts.filter((fact) => !words.includes(flat(fact)));
    assert.deepEqual(missing, [], `the ${where} leaves out what is signed`);
    // A part the answers hide is in none of them.
    assert.doesNotMatch(words, /Only you will have a login/, `the ${where} shows a hidden part`);
  }
  // The same total everywhere, and the card says it as the one to sign.
  assert.equal(card.totals.find((one: { total?: boolean }) => one.total).value, money(frozen.totalCents, frozen.currency));
  // A note the reader's assistant leaves on a payment step reaches the card with the step it is about.
  const noted = (await tool("leave_notes", { link: `${base}/d/${docId}`, notes: [{ at: "pay-balance", note: "This is due on the launch date you pick." }] })).structuredContent.view;
  assert.equal(noted.notes.at["pay-balance"][0].note, "This is due on the launch date you pick.");
  assert.ok(noted.parts.find((part: { id: string }) => part.id === "pay").steps.some((step: { id?: string }) => step.id === "pay-balance"));
  // A date question reads as a date in every step that counts from it.
  for (const words of Object.values(shown)) assert.doesNotMatch(words, /before the when /i);
});

test("the card and the page agree on every example a sender starts from", async (t) => {
  const { send, tool, base } = await start(t);
  const { examples } = await import("../src/examples.ts");
  for (const example of examples("2026-12-05")) {
    if ((example.doc as DocInput).form) continue;
    const docId = await send(example.doc as DocInput);
    const card = cardWords((await tool("try_answers", { link: `${base}/d/${docId}`, answers: {} })).structuredContent.view);
    const page = pageWords(await (await fetch(`${base}/d/${docId}`)).text());
    const totalCard = /Total[^$]*(\$[\d,]+\.\d\d)/.exec(card)?.[1];
    if (totalCard) assert.match(page, new RegExp(totalCard.replace(/[$.]/g, "\\$&")), `${example.slug}: the page's total is the card's`);
    for (const part of (example.doc as DocInput).parts) {
      if ("when" in part && part.when) continue;
      const words = part.kind === "heading" || part.kind === "text" || part.kind === "notice" || part.kind === "acknowledge" ? part.text.split(/\n\s*\n/) : part.kind === "choice" || part.kind === "field" ? [part.ask] : part.kind === "lines" ? part.items.map((item) => item.text) : [];
      for (const said of words) {
        assert.ok(card.includes(flat(said)), `${example.slug}: the card leaves out "${said.slice(0, 50)}"`);
        assert.ok(page.includes(flat(said)), `${example.slug}: the page leaves out "${said.slice(0, 50)}"`);
      }
    }
  }
});

test("a signed agreement says its next payment in words in the chat", async (t) => {
  const { send, tool, base, service, mailer } = await start(t);
  const docId = await send(deal());
  await service.freeze(docId, 1, { ...answers, ack: { "ack-content": true } });
  const { challengeId } = await service.requestCode(docId, 1);
  const code = /\b\d{6}\b/.exec(mailer.sent.at(-1)!.text)![0];
  await service.sign(docId, { challengeId, code, agree: true, typedName: "Ana Harbour", mark: [[[10, 50], [100, 90], [300, 40]]] });
  const said = await tool("try_answers", { link: `${base}/d/${docId}`, answers: {} });
  assert.match(said.structuredContent.view.closed, /^This agreement is signed\. Next: Deposit, \$[\d,.]+, due today\.$/);
  assert.doesNotMatch(JSON.stringify(said), /\[object Object\]/);
});

test("choices that come to less than the payments can't be signed", async (t) => {
  const { send, service } = await start(t);
  const docId = await send({ ...deal(), parts: [
    { kind: "lines", id: "price", items: [
      { id: "small", text: "Small", qty: 1, unitCents: 40000, kind: "choice", group: "Size" },
      { id: "large", text: "Large", qty: 1, unitCents: 100000, kind: "choice", group: "Size" },
    ] },
    { kind: "schedule", id: "pay", steps: [{ id: "deposit", text: "Deposit", cents: 50000 }, { id: "balance", text: "Balance", rest: true }] },
  ] });
  await assert.rejects(service.freeze(docId, 1, { group: { Size: "small" } }), { code: "bad_pick", message: /add up to \$500\.00, but with these choices the total is \$420\.00/ });
  assert.equal((await service.freeze(docId, 1, { group: { Size: "large" } })).n, 1);
});
