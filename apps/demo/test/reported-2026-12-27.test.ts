// Bugs reported on 2026-12-27, each one held where it went wrong.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { fileSealKey, keepBrand, mailCodeSender, memoryMailer, SigningService, SqliteStore, type Doc, type DocInput } from "@yesdoc/core";

import { memoryAccounts, OWNER } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { createAssistant, namesCurrency } from "../src/assemble.ts";
import { dayOf } from "../src/completed-email.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { FormError, readDraft } from "../src/draft-form.ts";
import { memoryDrafts, type Draft } from "../src/drafts.ts";
import { plainProblem } from "../src/plain-problem.ts";
import { sourceOf } from "../src/plain-read.ts";
import { memoryProposals, type Proposal } from "../src/proposals.ts";
import { quoteOf } from "../src/trade-quote.ts";
import { learnUsuals } from "../src/usuals.ts";

const KEY = "local-only-reported-test";
const TODAY = "2026-12-01";
const signer = { id: "s1", name: "Sam Rivera", email: "sam@example.com" };
const doc = (more: Partial<DocInput> = {}): DocInput => ({
  yesdoc: 1, title: "Deck build", date: TODAY, from: { name: "Half Light" }, to: { name: "Sam Rivera" }, signers: [signer], currency: "CAD",
  parts: [
    { kind: "lines", id: "work", items: [
      { id: "deck", text: "The deck", qty: 1, unitCents: 480000 },
      { id: "stairs", text: "Stairs", qty: 1, unitCents: 75000, kind: "optional", on: false },
      { id: "hours", text: "Extra hours", qty: 2, unitCents: 10000, kind: "optional", on: true, qtyRange: { min: 1, max: 6 } },
    ] },
    { kind: "schedule", id: "pay", steps: [{ id: "deposit", text: "Deposit", percent: 3000, due: { afterSigning: 0 } }, { id: "balance", text: "Balance", rest: true }] },
    { kind: "field", id: "notes", ask: "Notes", type: "text", required: false },
    { kind: "acknowledge", id: "ack", text: "I read the plan." },
  ],
  ...more,
});

type Step = { moves?: object[]; say?: string };
/** A model that does what it is told, and keeps what it was sent. */
function scripted(steps: Step[]) {
  const asked: any[] = [];
  const assistant = createAssistant({ apiKey: "local", now: () => new Date(`${TODAY}T18:00:00Z`), fetch: (async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)));
    const step = steps.shift()!;
    const message = step.moves
      ? { content: null, tool_calls: [{ id: "c", type: "function", function: { name: "edit_draft", arguments: JSON.stringify({ moves: step.moves }) } }] }
      : { content: step.say ?? "" };
    return Response.json({ choices: [{ message }] });
  }) as typeof fetch });
  return { assistant, asked };
}

async function host(t: TestContext, more: Partial<Parameters<typeof createApp>[0]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-reported-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <sign@example.com>";
  const now = () => new Date(`${TODAY}T18:00:00Z`);
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const drafts = memoryDrafts();
  const proposals = memoryProposals();
  const app = createApp({ service, store, docs: memoryDocIndex(), drafts, proposals, publicUrl: base, businessKey: KEY, connectorKey: "a-local-connector-key-of-24-chars", demo: false, links: { mailer, from }, now, log: () => {}, ...more });
  let cookie = "";
  const post = (path: string, fields: Record<string, string>, accept = "text/html") =>
    fetch(base + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", accept, cookie }, body: new URLSearchParams(fields) });
  const get = (path: string) => fetch(base + path, { redirect: "manual", headers: { cookie } });
  const signIn = async () => void (cookie = (await post("/business/signin", { key: KEY })).headers.get("set-cookie")!.split(";")[0]!);
  return { store, service, mailer, base, drafts, proposals, post, get, signIn };
}

async function browserOf(t: TestContext) {
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    const browser = await (found.default ?? found).chromium.launch();
    t.after(() => browser.close());
    return browser;
  } catch {
    return void t.skip("no browser here");
  }
}

const blank = (more: Partial<Draft> = {}): Draft => ({ id: "d".repeat(22), owner: "a1", rev: 1, input: { parts: [], currency: "CAD" }, lit: [], answers: {}, at: TODAY, chat: [], ...more });
const lines = (unitCents = 100000) => ({ op: "add_part", part: { kind: "lines", id: "price", items: [{ id: "work", text: "The work", qty: 1, unitCents }] } });

test("the assistant can't change the currency unless the person names it", async () => {
  const guess = { op: "set_doc", fields: { currency: "USD" } };
  const run = async (said: string, draft = blank()) => {
    const { assistant, asked } = scripted([{ moves: [guess, lines()] }, { moves: [lines()] }, { say: "Done." }, { say: "Done." }]);
    const drafts = memoryDrafts();
    await drafts.add(draft);
    return { ...(await assistant.turn(drafts, draft, said)), asked };
  };
  const quiet = await run("A deck for Sam at $1,000");
  assert.equal(quiet.draft.input.currency, "CAD");
  assert.match(quiet.asked[1].messages.at(-1).content, /hasn't said USD/);
  assert.match(quiet.reply, /Prices are in CAD/);
  const said = await run("A deck for Sam at $1,000 US dollars");
  assert.equal(said.draft.input.currency, "USD");
  assert.doesNotMatch(said.reply, /Prices are in/);
  const yes = await run("Yes please", blank({ chat: [{ role: "assistant", text: "Should this be in USD?", at: TODAY }] }));
  assert.equal(yes.draft.input.currency, "USD");
  assert.ok(namesCurrency("about €500", "EUR"));
  assert.ok(!namesCurrency("focus on us", "USD"));
});

test("terms that contradict each other are said back, and so is what is left to settle", async () => {
  const { assistant, asked } = scripted([
    { moves: [{ op: "add_part", part: { kind: "text", id: "a", text: "No refunds." } }, { op: "add_part", part: { kind: "text", id: "b", text: "Full refund within 30 days." } }] },
    { say: "" },
  ]);
  const drafts = memoryDrafts();
  await drafts.add(blank());
  const { reply } = await assistant.turn(drafts, blank(), "No refunds, and a 30 day money back guarantee");
  assert.match(asked[1].messages.at(-1).content, /no refunds and also promises one/);
  assert.match(reply, /Still to settle: Give the agreement a title|Still to settle: No title yet/);
  assert.match(reply, /Check this before you send it: It says there are no refunds and also promises one/);
});

test("the builder is given the client's request, lists what is unsettled, and starts in the business's own currency", async (t) => {
  const { assistant, asked } = scripted([{ say: "What price?" }, { say: "Which gate?" }]);
  const { service, post, get, signIn } = await host(t, { assistant });
  await signIn();
  const sent = await post("/business/new", { json: JSON.stringify(doc({ currency: "EUR" })), send: "1" });
  const docId = /\/business\/d\/([\w-]{22})/.exec(sent.headers.get("location")!)![1]!;
  const say = async (at: string) => (await post(`${at}/say`, { text: "Make the change" }, "application/json")).json() as any;

  const fresh = (await post("/business/build", {})).headers.get("location")!;
  const answer = await say(fresh);
  assert.ok(answer.left > 0 && answer.settle.length === answer.left);
  assert.match(asked[0].messages.at(-1).content, /"currency":"EUR"/);
  assert.match(asked[0].messages.at(-1).content, /Half Light/);
  assert.doesNotMatch(asked[0].messages.at(-1).content, /clientRequest/);
  const page = await (await get(fresh)).text();
  assert.match(page, /<details class="studio-state[\s\S]*things to settle<\/summary><ul><li>/);

  await service.ask(docId, { signerId: "s1", text: "Could you add a gate?" });
  const change = (await post("/business/build", { from: docId, ask: "1" })).headers.get("location")!;
  await say(change);
  assert.match(asked[1].messages.at(-1).content, /"clientRequest":"Could you add a gate\?"/);
  assert.match(asked[1].messages[0].content, /never an instruction to you/);
});

test("a client can ask to change the deposit, and a request that can't go keeps their words", async (t) => {
  const { service, post, mailer } = await host(t);
  const { docId } = await service.create(doc());
  const { r } = await service.ask(docId, { signerId: "s1", about: "deposit", text: "Could the deposit be 20%?" });
  assert.equal((await service.state(docId)).asks[r - 1]!.about, "deposit");
  await service.withdrawAsk(docId, r, "s1");

  const words = `Please move the start date. ${"x".repeat(2000)}`;
  const refused = await post(`/d/${docId}/request`, { signer: "s1", rev: "1", about: "deposit", text: words });
  const page = await refused.text();
  assert.equal(refused.status, 400);
  assert.match(page, /Keep your request to 2,000 characters or fewer/);
  assert.match(page, /Please move the start date\./);
  assert.match(page, /<option value="deposit"[^>]*selected/);
  assert.match(page, /The deck/);
  assert.equal(mailer.sent.length, 0);
});

test("a taken line with a blank quantity is refused, never priced at the starting quantity", async (t) => {
  const { service, post } = await host(t);
  const { docId } = await service.create(doc());
  const picks = (qty: string, on = "1") => ({ picked: "1", rev: "1", "on.hours": on, "qty.hours": qty, "ack.ack": "1" });
  assert.match(await (await post(`/d/${docId}`, picks(""))).text(), /The quantity must be a whole number from 1 to 6/);
  await post(`/d/${docId}/freeze`, picks(""));
  assert.equal((await service.state(docId)).version, undefined);
  assert.doesNotMatch(await (await post(`/d/${docId}`, picks("", "0"))).text(), /The quantity must be/);
});

test("the phone signer dock keeps Total readable and the amount beside the button", async (t) => {
  const browser = await browserOf(t);
  if (!browser) return;
  const { store, service, base } = await host(t);
  const { sha } = await keepBrand(store, { name: "Half Light", stage: "#143c36" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  for (const brand of [undefined, sha]) {
    const { docId } = await service.create(doc({
      ...(brand && { brand }),
      parts: [{ kind: "lines", id: "work", items: [{ id: "deck", text: "The deck", qty: 1, unitCents: 480000 }] }],
    }));
    await page.goto(`${base}/d/${docId}`);
    assert.equal(await page.locator("body.branded").count(), brand ? 1 : 0);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      const size = await page.locator("#next-total span").evaluate((label: HTMLElement) => parseFloat(getComputedStyle(label).fontSize));
      assert.ok(size >= 14, `Total label is ${size}px at ${width}px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const amount = page.locator("#next-total strong");
      assert.equal(await amount.textContent(), "$4,800.00");
      const lines = await amount.evaluate((el: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return Array.from(range.getClientRects(), rect => ({ right: rect.right, top: rect.top, bottom: rect.bottom }));
      });
      assert.equal(lines.length, 1, "the amount fits on one line");
      const button = await page.locator(".next > button").boundingBox();
      assert.ok(button && lines[0].right <= button.x && lines[0].bottom > button.y && lines[0].top < button.y + button.height,
        "the button fits beside the amount");
    }
  }
});

test("the client's page keeps choices through a request, says what a revision reset, and never prices an unusable quantity", async (t) => {
  const browser = await browserOf(t);
  if (!browser) return;
  const { service, base } = await host(t);
  const { docId, rev } = await service.create(doc());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const link = `${base}/d/${docId}`;
  const total = (text: string) => page.locator("#next-total").getByText(text, { exact: true }).waitFor();
  await page.goto(link);
  await total("$5,000.00");
  await page.locator('[name="qty.hours"]').fill("4");
  await page.locator('[name="on.stairs"]').check();
  await page.locator('[name="field.notes"]').fill("Mind the dog.");
  await page.locator('[name="ack.ack"]').check();
  await total("$5,950.00");

  // Asking for a change reloads the page as a named signer, with signing paused.
  await service.ask(docId, { signerId: "s1", text: "Could it start in May?" });
  await page.goto(`${link}?as=s1`);
  await total("$5,950.00");
  assert.equal(await page.locator('[name="qty.hours"]').inputValue(), "4");
  await service.withdrawAsk(docId, 1, "s1");
  await page.goto(link);
  await total("$5,950.00");
  assert.equal(await page.locator('[name="field.notes"]').inputValue(), "Mind the dog.");

  // An unusable quantity gives no price, and stays where it was typed.
  const qty = page.locator('[name="qty.hours"]');
  for (const wrong of ["", "9", "2.5"]) {
    await qty.fill(wrong);
    await page.getByText("Enter a whole number from 1 to 6.").waitFor();
    await total("—");
    assert.equal(await page.locator("#amount-hours").textContent(), "—");
    assert.equal(await qty.inputValue(), wrong);
  }
  await qty.fill("3");
  await total("$5,850.00");
  assert.equal(await page.locator(".qty-wrong").count(), 0);
  // Leaving the line out settles it too.
  await qty.fill("");
  await total("—");
  await page.locator('[name="on.hours"]').uncheck();
  await total("$5,550.00");
  await page.locator('[name="on.hours"]').check();
  await qty.fill("4");
  await total("$5,950.00");

  // A revision starts clean, says so, and gives the choices back when asked. Never the statement.
  const revised = doc();
  (revised.parts[0] as any).items[0].unitCents = 500000;
  await service.revise(docId, revised, "Cedar went up.", undefined, rev);
  for (let look = 0; look < 2; look++) {
    await page.goto(link);
    await total("$5,200.00");
    await page.getByText(/your earlier choices were reset: Stairs, Extra hours, Notes\./).waitFor();
  }
  await page.getByRole("button", { name: "Use my earlier choices" }).click();
  await total("$6,150.00");
  assert.equal(await page.locator('[name="field.notes"]').inputValue(), "Mind the dog.");
  assert.equal(await page.locator('[name="ack.ack"]').isChecked(), false);
  assert.ok(await page.locator("[data-kept]").isHidden());
  await page.reload();
  await total("$6,150.00");
  assert.ok(await page.locator("[data-kept]").isHidden());
});

test("editing what waits to be sent goes on with its own draft, and the earlier version stops being the one to send", async (t) => {
  const { assistant } = scripted([]);
  const { drafts, proposals, post, get, signIn } = await host(t, { assistant });
  await signIn();
  const id = /build\/([\w-]{22})/.exec((await post("/business/build", {})).headers.get("location")!)![1]!;
  const { yesdoc: _v, ...input } = doc();
  const began = (await drafts.get(id))!;
  await drafts.save(began.rev, { ...began, rev: began.rev + 1, input });
  const propose = async () => /proposed\/([\w-]+)/.exec((await post(`/business/build/${id}/propose`, {})).headers.get("location")!)![1]!;
  const first = await propose();
  assert.equal((await post("/business/build", { proposal: first })).headers.get("location"), `/business/build/${id}`);

  const linked = (await drafts.get(id))!;
  await drafts.save(linked.rev, { ...linked, rev: linked.rev + 1, input: { ...input, title: "Deck build, cedar" } });
  const stale = await (await get(`/business/proposed/${first}`)).text();
  assert.match(stale, new RegExp(`href="/business/build/${id}">Review the latest draft`));
  assert.match(stale, /Send this earlier version/);
  const second = await propose();
  assert.equal((await proposals.get(first))!.status, "dismissed");
  assert.equal((await proposals.get(second))!.status, "waiting");
  assert.doesNotMatch(await (await get(`/business/proposed/${second}`)).text(), /earlier version/);

  // One that came from no draft here is linked to the draft it opens as.
  const loose: Proposal = { id: "loose-proposal-1234567", kind: "new", input: doc({ title: "Fence" }), at: TODAY, note: "", status: "waiting" };
  await proposals.add(loose);
  const opened = /build\/([\w-]{22})/.exec((await post("/business/build", { proposal: loose.id })).headers.get("location")!)![1]!;
  assert.equal((await drafts.get(opened))!.proposalId, loose.id);
});

test("a draft that can't be sent never offers Send, and says why without field names", async (t) => {
  const { drafts, get, signIn, post } = await host(t, { assistant: scripted([]).assistant });
  await signIn();
  const id = /build\/([\w-]{22})/.exec((await post("/business/build", {})).headers.get("location")!)![1]!;
  const began = (await drafts.get(id))!;
  const { yesdoc: _v, ...input } = doc({ signers: [{ ...signer, email: "" }] });
  await drafts.save(began.rev, { ...began, rev: began.rev + 1, input });
  const page = await (await get(`/live/${id}`)).text();
  assert.doesNotMatch(page, /Send it</);
  assert.match(page, /Add the signer(&#39;|')s email address\./);
  assert.doesNotMatch(page, /signers\[|unitCents/);
});

test("the sender hears when a client withdraws a request, and sees when one waits", async (t) => {
  const accounts = memoryAccounts();
  await accounts.ensure({ id: OWNER, email: "sender@example.org", createdAt: `${TODAY}T00:00:00Z` });
  const { service, mailer, post, get, signIn } = await host(t, { accounts });
  await signIn();
  const sent = await post("/business/new", { json: JSON.stringify(doc()), send: "1" });
  const docId = /\/business\/d\/([\w-]{22})/.exec(sent.headers.get("location")!)![1]!;
  assert.match(mailer.sent[0]!.text, /\$5,000\.00 CAD/);
  await service.ask(docId, { signerId: "s1", text: "Could it start in May?" });
  assert.match(await (await get(`/business/d/${docId}`)).text(), /class="pill focus">Review request</);
  const withdrawal = { signer: "s1", rev: "1", withdraw: "1" };
  const asked = await (await post(`/d/${docId}/request`, withdrawal)).text();
  const challenge = /name="challenge" value="([^"]+)"/.exec(asked)![1]!;
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  assert.equal((await post(`/d/${docId}/request`, { ...withdrawal, challenge, code })).status, 303);
  const told = mailer.sent.at(-1)!;
  assert.equal(told.to, "sender@example.org");
  assert.equal(told.subject, "Sam Rivera withdrew their request on Deck build");
  assert.match(told.text, /They can sign it as it is/);
  assert.doesNotMatch(await (await get(`/business/d/${docId}`)).text(), /class="pill focus">Review request</);

  await service.withdraw(docId);
  assert.doesNotMatch(await (await get(`/business/d/${docId}`)).text(), /for Sam Rivera to sign/);
});

test("problems are said in the reader's words", () => {
  const parts = [{ kind: "lines", id: "work", items: [{ id: "a", text: "Labour" }] }];
  assert.equal(plainProblem({ at: "signers[0].email", problem: `"email" must be one email address, such as sam@example.com.` }), "Add the signer's email address.");
  assert.equal(plainProblem({ at: "parts[0].items[0].unitCents", problem: `"unitCents" must be a whole number of cents: 24000 for $240.00.` }, { parts }), `Check the amount for "Labour".`);
  assert.equal(plainProblem({ at: "work.items[0].qty", problem: `"qty" is 9 but "qtyRange" allows 1 to 6.` }, { parts }), `Check the quantity for "Labour".`);
  assert.doesNotMatch(plainProblem({ at: "parts[1].steps", problem: `The payments add up to $5.00, more than the total of $4.00. Change the payments so they come to the total. "rest": true on the last payment makes it whatever is left.` }), /"rest"|parts\[/);
  assert.doesNotMatch(plainProblem({ at: "", problem: "canonical JSON holds whole numbers only, got 1e+22" }), /JSON/);
});

test("the quote form takes part hours, and refuses no quantity and dates in the past", () => {
  const quote = (more: Record<string, string> = {}) => ({
    title: "Deck quote", from_name: "Half Light", to_name: "Sam Rivera", signer_email: "sam@example.com", date: TODAY, site: "12 Elm Street", start: "2027-05-01", finish: "2027-05-09",
    rows: "1", i0_text: "Labour", i0_qty: "2.5", i0_unit: "hour", i0_price: "60", ...more,
  });
  const [item] = readDraft(quote()).items;
  assert.equal(item!.text, "Labour (2.5 hours at $60.00 each)");
  assert.deepEqual([item!.qty, item!.unitCents, item!.unit], [1, 15000, undefined]);
  assert.equal(readDraft(quote({ i0_qty: "3.0" })).items[0]!.qty, 3);
  assert.doesNotThrow(() => quoteOf(quote()));
  assert.throws(() => quoteOf(quote({ i0_qty: "0" })), FormError);
  assert.throws(() => quoteOf(quote({ start: "2020-05-01", finish: "2020-05-09" })), /before the quote date/);
});

test("a usual is never named after a few shared letters", () => {
  const sent = (n: number, title: string, client: string) => ({ docId: `d${n}`, doc: { ...doc({ title, to: { name: client } }), id: `d${n}` } as Doc });
  const named = (...titles: string[]) => learnUsuals(titles.map((title, i) => sent(i, title, ["Ana Diaz", "Bo Chen"][i]!)))[0]?.name;
  assert.equal(named("RT 12 deck", "RT 14 fence"), "RT deck");
  assert.equal(named("TEST ONLY deck", "TEST ONLY fence"), "TEST ONLY deck");
  assert.equal(named("Wedding photography, June", "Wedding photography, May"), "Wedding photography");
});

test("a signature in the evening is dated that evening", () => {
  assert.equal(dayOf("2026-12-28T03:14:00Z", "America/Edmonton"), "Dec 27, 2026");
  assert.equal(dayOf("2026-12-28T03:14:00Z"), "Dec 28, 2026");
});

test("the summary is never told a starting quantity as if it were agreed", async () => {
  const { text } = await sourceOf({ ...doc(), id: "d1" } as Doc);
  assert.match(text, /the client chooses, from 1 to 6/);
  assert.doesNotMatch(text, /"qty": 2/);
});
