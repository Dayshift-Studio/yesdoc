// What the 2026-12-29 retest still found, each one held where it went wrong.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { PDFDocument } from "pdf-lib";

import { checkPayments, checkSense, conflictsIn, fileSealKey, mailCodeSender, memoryMailer, previewDoc, SigningService, SqliteStore, type Doc, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { createAssistant, equalPayments, tidyMoves } from "../src/assemble.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryDrafts, type Draft } from "../src/drafts.ts";
import { plainProblem } from "../src/plain-problem.ts";
import { memoryWaitingSends } from "../src/sends.ts";
import { kindOfTitle } from "../src/usuals.ts";

const KEY = "local-only-retest-key";
const TODAY = "2026-12-29";
const lines = (cents: number) => ({ kind: "lines" as const, id: "work", items: [{ id: "job", text: "The job", qty: 1, unitCents: cents }] });
const doc = (more: Partial<DocInput> = {}): DocInput => ({
  yesdoc: 1, title: "Shed painting", date: TODAY, from: { name: "Half Light" }, to: { name: "Lee Park" }, currency: "CAD",
  signers: [{ id: "lee", name: "Lee Park", email: "lee@example.com" }], parts: [lines(155216)], ...more,
});
const paid = (shares: (number | "rest")[], cents = 155216) => {
  const steps = shares.map((share, i) => ({ id: `p${i}`, text: `Payment ${i + 1}`, ...(share === "rest" ? { rest: true as const } : { percent: share }) }));
  const whole = { ...doc({ parts: [lines(cents), { kind: "schedule", id: "pay", steps }] }), id: "d1" } as Doc;
  const part = previewDoc(whole).shown.parts.find((one) => one.kind === "schedule")!;
  return { amounts: part.kind === "schedule" ? part.steps.map((step) => step.cents) : [], ...checkPayments(whole) };
};

const blank = (more: Partial<Draft> = {}): Draft => ({ id: "d".repeat(22), owner: "a1", rev: 1, input: { parts: [], currency: "CAD" }, lit: [], answers: {}, at: TODAY, chat: [], ...more });
async function run(steps: { moves?: object[]; say?: string }[], said: string, draft = blank()) {
  const asked: any[] = [];
  const assistant = createAssistant({ apiKey: "local", now: () => new Date(`${TODAY}T18:00:00Z`), fetch: (async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    const step = steps.shift()!;
    return Response.json({ choices: [{ message: step.moves ? { content: null, tool_calls: [{ id: "c", type: "function", function: { name: "edit_draft", arguments: JSON.stringify({ moves: step.moves }) } }] } : { content: step.say ?? "" } }] });
  }) as typeof fetch });
  const drafts = memoryDrafts();
  await drafts.add(draft);
  return { ...(await assistant.turn(drafts, draft, said)), asked };
}

test("shares that mean equal payments come to equal payments, and always to the whole total", () => {
  const thirds = [51739, 51739, 51738];
  assert.deepEqual(paid([3333, 3333, "rest"]).amounts, thirds);
  assert.deepEqual(paid([3333, 3333, 3334]).amounts, thirds);
  assert.deepEqual(paid([3333, 3333, 3333]).amounts, thirds);
  assert.deepEqual(paid([3334, 3333, 3333]).amounts, thirds);
  const sixths = paid([1667, 1667, 1667, 1667, 1667, 1667]);
  assert.deepEqual(sixths.problems, []);
  assert.equal(sixths.amounts.reduce((sum, one) => sum! + one!, 0), 155216);
  // Half up front, then three equal payments of what is left.
  assert.deepEqual(paid([5000, 1667, 1667, "rest"]).amounts, [77608, 25869, 25869, 25870]);
  // Shares that say what they mean are left as they are.
  assert.deepEqual(paid([3000, "rest"], 100000).amounts, [30000, 70000]);
  assert.deepEqual(paid([3300, 3300, "rest"], 100000).amounts, [33000, 33000, 34000]);
  assert.deepEqual(paid([3333, "rest"], 100000).amounts, [33330, 66670]);
  assert.deepEqual(paid([1000, 1000], 100000).amounts, [10000, 10000]);
  assert.match(paid([7000, 7000]).problems[0]!.problem, /140%/);
  // Any total and any count: nothing lost, and no payment a dollar out.
  for (let n = 2; n <= 12; n++) for (const cents of [1, 99, 100000, 155216, 333331]) {
    const { amounts } = paid([...Array(n - 1).fill(Math.round(10000 / n)), "rest"], cents);
    assert.equal(amounts.reduce((sum, one) => sum! + one!, 0), cents, `${n} payments of ${cents}`);
    if (cents > 1000) assert.ok(Math.max(...(amounts as number[])) - Math.min(...(amounts as number[])) < n, `${n} payments of ${cents}: ${amounts}`);
  }
});

test("the builder makes payments equal when that is what was asked, whatever the model wrote", async () => {
  assert.equal(equalPayments("split the payments into three equal payments"), 3);
  assert.equal(equalPayments("split it evenly over 4 instalments"), 4);
  assert.equal(equalPayments("three payments"), undefined);
  const uneven = [517.33, 517.33, 517.5].map((amount, i) => ({ id: `p${i}`, text: `Payment ${i + 1}`, cents: Math.round(amount * 100) }));
  const draft = blank({ input: { ...doc({ parts: [lines(100000)] }), yesdoc: undefined } as Draft["input"] });
  const { reply, draft: after } = await run([
    { moves: [{ op: "set", id: "job", fields: { unitCents: 155216 } }, { op: "add_part", part: { kind: "schedule", id: "pay", steps: uneven } }] },
    { say: "Done, three payments of $517.33, $517.33 and $517.50." },
  ], "Change the price to $1,552.16 and split the payments into three equal payments", draft);
  assert.match(reply, /\$517\.39, Payment 2: \$517\.39, Payment 3: \$517\.38/);
  assert.doesNotMatch(reply, /517\.50/);
  assert.deepEqual((after.input.parts as any[]).at(-1).steps.map((step: any) => step.percent ?? step.rest), [3333, 3333, true]);
});

test("a part written the wrong way is fixed or finished before the person hears it is done", async () => {
  assert.deepEqual(tidyMoves([{ op: "add_part", part: { type: "lines", id: "a", items: [] } }]), [{ op: "add_part", part: { kind: "lines", id: "a", items: [] } }]);
  const field = { op: "add_part", part: { kind: "field", id: "a", ask: "Where?", type: "text" } };
  assert.deepEqual(tidyMoves([field]), [field]);

  const both = await run([{ moves: [{ op: "add_part", part: { ...lines(100000), type: "lines" } }] }, { say: "Who is it for?" }], "Shed painting for $1,000 CAD");
  assert.equal((both.draft.input.parts as any[]).length, 1);
  assert.equal(both.asked.length, 2);

  const wrong = { kind: "lines", id: "work", items: [{ id: "job", text: "Paint the shed", price: 1000 }] };
  const sentBack = await run([
    { moves: [{ op: "add_part", part: wrong }] },
    { say: "Done." },
    { moves: [{ op: "remove", id: "work" }, { op: "add_part", part: lines(100000) }] },
    { say: "Your quote is on the page." },
  ], "Shed painting for $1,000 CAD");
  assert.match(sentBack.asked[2].messages.at(-1).content, /not on the page because they are written wrong: work/);
  assert.match(sentBack.reply, /^Your quote is on the page\./);
  // A model that never gets it right stops, and the person reads no code.
  const stuck = await run([{ moves: [{ op: "add_part", part: wrong }] }, { say: "" }, { say: "" }, { say: "" }], "Shed painting for $1,000 CAD");
  assert.equal(stuck.asked.length, 4);
  assert.doesNotMatch(stuck.reply, /unitCents|has no key|kind/);
  assert.equal(plainProblem({ at: "work.type", problem: `A "lines" part has no key "type". Remove it. The keys are: kind, id, items, title.` }, { parts: [wrong] }), "The price list isn't finished.");
});

test("two things asked for that can't both hold are always said back", async () => {
  const { reply, asked } = await run([{ moves: [{ op: "add_part", part: lines(100000) }] }, { say: "Done." }], "A $1,000 CAD deck. Work starts March 20, 2027 and finishes March 10, 2027.");
  assert.match(asked[0].messages.at(-1).content, /"conflicts":\["The work would finish on March 10, 2027/);
  assert.match(reply, /don't fit together\. The work would finish on March 10, 2027, before it starts on March 20, 2027\. Which is right\?/);
  assert.deepEqual(conflictsIn("Work starts March 10, 2027 and finishes March 20, 2027. 30% deposit, no refunds."), []);
  assert.match(conflictsIn("No refunds, but they can cancel any time and get their money back")[0]!, /no refunds and also promises one/);
  assert.match(conflictsIn("Use a non-refundable deposit that is fully refunded if they cancel")[0]!, /deposit isn't refundable/);
});

test("a deposit that is kept and given back is pointed out, and ordinary deposit terms are not", () => {
  const wrong = (...texts: string[]) => checkSense({ ...doc({ parts: texts.map((text, i) => ({ kind: "text" as const, id: `t${i}`, text })) }), id: "d1" } as Doc, TODAY).map((one) => one.problem);
  for (const texts of [
    ["The deposit is non-refundable.", "If the client cancels, the deposit is refunded in full."],
    ["The non-refundable deposit is fully refunded if Pat cancels."],
    ["The deposit is non-refundable but will be returned if the client cancels."],
    ["A non-refundable deposit is due at signing.", "The client gets a full refund if they cancel."],
  ]) assert.match(wrong(...texts).join(" "), /deposit isn't refundable and also gives it back/, texts.join(" "));
  for (const texts of [
    ["The deposit is non-refundable."],
    ["The deposit is non-refundable.", "If we cancel, the deposit is refunded in full."],
    ["The deposit is non-refundable.", "The client gets a full refund of everything except the deposit."],
    ["The deposit is non-refundable after 30 days.", "The deposit is refunded in full if the client cancels within 30 days."],
    ["The deposit is non-refundable and will not be returned if the client cancels."],
  ]) assert.deepEqual(wrong(...texts), [], texts.join(" "));
  const labelled = { ...doc({ parts: [lines(1000), { kind: "schedule", id: "pay", steps: [{ id: "d", text: "Non-refundable deposit", percent: 5000 }, { id: "b", text: "Balance", rest: true }] }, { kind: "text", id: "t", text: "The deposit is refunded in full if the client cancels." }] }), id: "d1" } as Doc;
  assert.match(checkSense(labelled, TODAY)[0]!.problem, /Non-refundable deposit/);
});

test("a tracking label doesn't become part of a usual's name", () => {
  assert.equal(kindOfTitle("TEST ONLY: section invoice check", "Test Client"), "Section invoice check");
  assert.equal(kindOfTitle("Deck build for Sam Rivera", "Sam Rivera"), "Deck build");
  assert.equal(kindOfTitle("Sam's deck", "Sam Rivera"), "deck");
  assert.equal(kindOfTitle("HVAC: furnace install"), "HVAC: furnace install");
});

async function host(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-retest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer(), from = "YesDoc <sign@example.com>", now = () => new Date(`${TODAY}T18:00:00Z`);
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const app = createApp({ service, store, docs: memoryDocIndex(), openSend: { sends: memoryWaitingSends() }, publicUrl: base, businessKey: KEY, connectorKey: "a-local-connector-key-of-24-chars", demo: false, links: { mailer, from }, now, log: () => {} });
  const post = (path: string, fields: Record<string, string>, cookie = "") => fetch(base + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie }, body: new URLSearchParams(fields) });
  const cookie = (await post("/business/signin", { key: KEY })).headers.get("set-cookie")!.split(";")[0]!;
  return { base, service, cookie, post: (path: string, fields: Record<string, string>) => post(path, fields, cookie) };
}
const textOf = (page: string) => page.replace(/&#39;/g, "'").replace(/&quot;/g, '"');

test("the quote form says what is wrong without field names", async (t) => {
  const { post } = await host(t);
  const quote = { title: "Deck quote", from_name: "Half Light", to_name: "Pat", signer_email: "pat@example", date: TODAY, site: "12 Elm Street", start: "2027-05-01", finish: "2027-05-09", rows: "1", i0_text: "Deck", i0_qty: "1", i0_price: "1000" };
  const email = textOf(await (await post("/business/trades", quote)).text());
  assert.match(email, /Check the signer's email address: "pat@example" isn't complete\./);
  assert.doesNotMatch(email, /signers\[0\]/);
  const currency = textOf(await (await post("/business/trades", { ...quote, signer_email: "pat@example.com", currency: "ZZZ" })).text());
  assert.match(currency, /"ZZZ" isn't a currency/);
  assert.doesNotMatch(currency, /currency: "/);
});

test("the try page shows what disagrees before it is sent", async (t) => {
  const { base } = await host(t);
  const look = async (parts: DocInput["parts"], more: Partial<DocInput> = {}) => textOf(await (await fetch(`${base}/try?d=${encodeURIComponent(JSON.stringify(doc({ parts, ...more })))}`)).text());
  const twice = await look([lines(1000), { kind: "text", id: "a", text: "This is a 6-month agreement." }, { kind: "text", id: "b", text: "The term is 1 year." }]);
  assert.match(twice, /Check these first/);
  assert.match(twice, /two different lengths/);
  assert.doesNotMatch(await look([lines(1000)]), /Check these first/);
});

test("a signed agreement keeps the amounts it was signed at", async (t) => {
  const { service } = await host(t);
  const { docId } = await service.create(doc({ parts: [lines(155216), { kind: "schedule", id: "pay", steps: [{ id: "a", text: "First", percent: 3333 }, { id: "b", text: "Second", percent: 3333 }, { id: "c", text: "Third", rest: true }] }] }));
  const { obligations } = await import("@yesdoc/core");
  const { doc: signed } = await service.doc(docId);
  const due = obligations(signed, {}, { totalCents: 155216, signedOn: TODAY, today: TODAY, paidCents: 0, signedCents: { a: 51733, b: 51733, c: 51750 } });
  assert.deepEqual(due.steps.map((step) => step.cents), [51733, 51733, 51750]);
});

test("typed text a PDF can't print is said while it is typed, and never sent", async (t) => {
  let browser: any;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    browser = await (found.default ?? found).chromium.launch();
  } catch {
    return t.skip("no browser here");
  }
  t.after(() => browser.close());
  const { base, cookie } = await host(t);
  const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const [name, value] = cookie.split("=");
  await context.addCookies([{ name, value, url: base }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const pdf = await PDFDocument.create();
  pdf.addPage([612, 792]).drawText("A form", { x: 40, y: 740 });
  await page.goto(`${base}/business/upload`);
  await page.locator('input[type="file"]').first().setInputFiles({ name: "form.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByRole("button", { name: "Upload and find signature spots" }).click();
  await page.locator(".fe-sheet canvas").first().waitFor();
  await page.locator("button.fill-tool").first().click();
  await page.locator(".fe-sheet").first().click({ position: { x: 200, y: 150 } });
  await page.locator(".fe-fill-input").fill("Été 日本");
  await page.locator(".fe-fill-wrong", { hasText: "Can’t print “日”" }).waitFor();
  await page.getByText("This PDF can’t print “日” (page 1).").first().waitFor();
  await page.keyboard.press("Enter");
  await page.locator(".fe-place.fill.too-long").waitFor();
  await page.locator(".fe-place.fill.text").dblclick();
  await page.locator(".fe-fill-input").fill("Été – 5 €");
  await page.keyboard.press("Enter");
  await page.locator(".fe-place.fill.text .printed").waitFor();
  assert.equal(await page.getByText("can’t print").count(), 0);
});
