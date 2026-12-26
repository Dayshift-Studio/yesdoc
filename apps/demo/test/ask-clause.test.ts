// Asking your own AI about a clause: where the icon is, what the question is
// about, and that asking never touches the choices or the way to sign.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { clauseAt, clausesOf, wordsAbout } from "../src/clauses.ts";
import { memoryDesk } from "../src/desk.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryOAuth } from "../src/oauth.ts";

const cleaning: DocInput = {
  yesdoc: 1,
  title: "Studio cleaning",
  date: "2026-12-01",
  from: { name: "Bright & Co" },
  to: { name: "Sam Rivera" },
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  currency: "CAD",
  parts: [
    { kind: "text", id: "intro", text: "Every Friday after closing." },
    { kind: "heading", id: "price", text: "Price" },
    { kind: "lines", id: "work", items: [
      { id: "clean", text: "Weekly clean", qty: 1, unitCents: 14000 },
      { id: "glass", text: "Outside windows", qty: 1, unitCents: 9000, kind: "optional", on: false },
    ] },
    { kind: "heading", id: "stop", text: "Cancelling" },
    { kind: "text", id: "notice", text: "Either of us can stop with 30 days' notice." },
    { kind: "text", id: "late", text: "A visit cancelled the same day is charged in full." },
  ],
};

async function start(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-ask-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <sign@example.com>";
  const now = () => new Date("2026-12-01T18:00:00Z");
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const accounts = memoryAccounts();
  const oauth = memoryOAuth();
  const desk = memoryDesk();
  const app = createApp({ service, store, docs: memoryDocIndex(), publicUrl: base, businessKey: "local-only-ask-test", accounts, oauth, desk, demo: false, links: { mailer, from }, now, log: () => {} });
  const { docId } = await service.create(cleaning);
  const { doc } = await service.doc(docId);
  return { base, docId, doc, desk, accounts, oauth, mailer, now, service };
}

test("a heading and the part under it are one clause, and a question there covers the section", async (t) => {
  const { doc } = await start(t);
  const clauses = clausesOf(doc);
  assert.deepEqual([...clauses].filter(([, one]) => one.asks).map(([id]) => id), ["intro", "price", "stop", "late"]);
  assert.deepEqual([...clauses].filter(([, one]) => one.section).map(([id]) => id), ["intro", "price", "stop"]);
  assert.equal(clauseAt(doc, "glass")?.at, "price", "a line belongs to the clause it is in");
  assert.equal(clauseAt(doc, "gone"), undefined);
  assert.match(wordsAbout(doc, "stop"), /30 days[\s\S]*same day/);
  assert.doesNotMatch(wordsAbout(doc, "price"), /30 days/);
  assert.doesNotMatch(wordsAbout(doc, "late"), /30 days/);
});

test("asking about a clause, with and without a connected AI", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const { base, docId, desk, accounts, oauth, mailer, now, service } = await start(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  t.after(() => browser.close());
  const link = `${base}/d/${docId}`;
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route(/claude\.ai|chatgpt\.com/, (route: any) => route.fulfill({ body: "chat" }));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error: Error) => problems.push(error.message));
  const icon = (id: string) => page.locator(`#ask-${id} > .ask-dot`);
  const seen = (id: string) => icon(id).evaluate(async (node: any) => {
    await Promise.all(node.getAnimations().map((one: any) => one.finished));
    const { display, opacity } = getComputedStyle(node);
    return display !== "none" && Number(opacity) > 0;
  });
  const panel = page.locator("#ask-panel");

  // No AI connected: the question goes into the reader's own chat, and YesDoc keeps nothing.
  await page.goto(link);
  await page.mouse.move(2, 2);
  assert.equal(await seen("stop"), false, "nothing shows until the mouse is on a clause");
  await page.locator("#ask-notice").hover();
  assert.equal(await seen("stop"), true, "the clause under a heading shows the heading's icon");
  await page.locator("#ask-late").hover();
  assert.equal(await seen("late"), true);
  assert.equal(await seen("stop"), false);
  await icon("late").click();
  assert.match(await panel.locator("[data-ask-about]").innerText(), /same day/);
  await panel.locator("textarea").fill("Even if I'm sick?");
  for (const [name, start] of [["Ask Claude", "https://claude.ai/new?q="], ["Ask ChatGPT", "https://chatgpt.com/?q="]] as const) {
    const href = (await panel.getByRole("link", { name }).getAttribute("href"))!;
    assert.ok(href.startsWith(start));
    const say = decodeURIComponent(href.slice(start.length));
    assert.ok(say.startsWith(link) && say.includes("same day") && say.endsWith("Even if I'm sick?"), say);
  }
  assert.equal((await desk.asks("sam@example.com")).length, 0);
  await page.keyboard.press("Escape");
  assert.equal(await panel.isVisible(), false);
  assert.equal(await icon("late").evaluate((node: any) => node === document.activeElement), true, "closing goes back to the clause");

  // Two identical headings need distinct prompts even without a YesDoc inbox.
  const repeated = await service.create({ ...cleaning, parts: [
    ...cleaning.parts,
    { kind: "heading", id: "later", text: "Cancelling" },
    { kind: "text", id: "refund", text: "If we cancel, you receive a full refund." },
  ] });
  await page.goto(`${base}/d/${repeated.docId}`);
  for (const [id, n] of [["stop", 1], ["later", 2]] as const) {
    await icon(id).click();
    await panel.locator("textarea").fill("How long do I have?");
    const label = `Cancelling (${n} of 2)`;
    assert.equal(await panel.locator("[data-ask-about]").innerText(), label);
    for (const name of ["Ask Claude", "Ask ChatGPT"]) {
      const href = await panel.getByRole("link", { name }).getAttribute("href");
      assert.ok(new URL(href).searchParams.get("q")?.includes(label));
    }
    await page.keyboard.press("Escape");
  }

  // Signed in, with their Claude connected.
  await page.goto(`${base}/business/signin`);
  await page.locator("input[name=email]").first().fill("sam@example.com");
  await Promise.all([page.waitForResponse((one: any) => one.request().method() === "GET" && /signin/.test(one.url())), page.keyboard.press("Enter")]);
  await page.waitForLoadState();
  await page.goto(/https?:\/\/\S+\/business\/signin\/[\w-]{22}/.exec(mailer.sent.at(-1)!.text)![0]);
  await page.locator("main form button").first().click();
  await page.waitForLoadState();
  const account = await accounts.ensure({ id: "unused", email: "sam@example.com", createdAt: now().toISOString() });
  await oauth.addClient({ id: "claude", name: "Claude", redirectUris: ["https://claude.ai/cb"], createdAt: now().toISOString() });
  await oauth.putToken({ hash: "refresh", kind: "refresh", clientId: "claude", account: account.id, grant: "g1", createdAt: now().toISOString(), expiresAt: "2027-12-01T00:00:00Z" });
  // Twice, from two of its apps: still one Claude.
  await oauth.putToken({ hash: "refresh2", kind: "refresh", clientId: "claude", account: account.id, grant: "g2", createdAt: now().toISOString(), expiresAt: "2027-12-01T00:00:00Z" });
  await page.goto(link);
  await page.getByRole("checkbox", { name: /Outside windows/ }).check();
  await page.waitForFunction(() => document.querySelector("#next-total strong")?.textContent === "$230.00");
  await page.locator("#ask-stop").hover();
  await icon("stop").click();
  await panel.locator("textarea").fill("Can I stop by text message?");
  // Their Claude opens with the question at once, and the question is kept for its answer to land on.
  assert.equal(await panel.getByRole("link", { name: "Ask ChatGPT" }).count(), 0, "only the AI they connected");
  const [chat] = await Promise.all([context.waitForEvent("page"), panel.getByRole("link", { name: "Ask Claude" }).click()]);
  const say = new URL(chat.url()).searchParams.get("q")!;
  assert.ok(say.startsWith(`${link}\n\nAbout the part “Cancelling”: Can I stop by text message?`), say);
  assert.match(say, /If this question is in my YesDoc inbox/);
  await chat.close();
  await panel.locator(".ai-thread:visible").waitFor();
  assert.equal(await panel.locator("textarea").inputValue(), "");
  assert.equal(await icon("stop").getAttribute("data-state"), "", "nothing marks the clause until there is an answer");
  assert.equal(await page.locator("#next-total strong").innerText(), "$230.00", "asking leaves the choices alone");
  const [kept] = await desk.asks("sam@example.com");
  assert.equal(kept!.at, "stop");
  assert.equal(kept!.rev, 1);
  assert.equal(kept!.text, "Can I stop by text message?");

  // The answer arrives when they come back to the page. Another clause doesn't show it; the whole agreement does.
  await desk.answer("sam@example.com", kept!.id, { text: "Yes, text counts as writing. <b>Keep a copy.</b>", by: "Claude", at: now().toISOString() });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.getByText("Yes, text counts as writing. <b>Keep a copy.</b>").waitFor();
  assert.equal(await icon("stop").getAttribute("data-state"), "answered");
  await page.keyboard.press("Escape");
  await page.locator("#ask-price").hover();
  await icon("price").click();
  assert.equal(await panel.locator(".ai-thread:visible").count(), 0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Private questions/ }).click();
  assert.equal(await panel.locator(".ai-thread:visible").count(), 1);
  await page.keyboard.press("Escape");

  // A failed handoff to a copy-only assistant must not create an inbox entry.
  await oauth.addClient({ id: "grok", name: "Grok", redirectUris: ["https://grok.com/cb"], createdAt: now().toISOString() });
  await oauth.putToken({ hash: "refresh3", kind: "refresh", clientId: "grok", account: account.id, grant: "g3", createdAt: now().toISOString(), expiresAt: "2027-12-01T00:00:00Z" });
  await page.reload();
  await icon("price").click();
  const copy = panel.locator("[data-ask-copy]");
  const field = panel.locator("textarea");
  const saved = () => desk.asks("sam@example.com");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async () => { throw new Error("denied"); } },
  }));
  const question = "Are windows included?";
  await field.fill(question);
  await copy.click();
  await panel.getByText(/Couldn’t copy/).waitFor();
  assert.equal(await field.inputValue(), question);
  assert.equal((await saved()).length, 1);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async (text: string) => { document.body.dataset.copied = text; } },
  }));
  // A new draft typed during the retry must survive the earlier save.
  let resume!: () => void;
  const paused = new Promise<void>((resolve) => { resume = resolve; });
  await page.route("**/ask-here", async (route: any) => { await paused; await route.continue(); }, { times: 1 });
  await Promise.all([page.waitForRequest("**/ask-here"), copy.click()]);
  assert.ok((await page.locator("body").getAttribute("data-copied")).includes(question));
  await field.fill("What about tax?");
  resume();
  await panel.locator(".ai-thread:visible").waitFor();
  assert.equal(await field.inputValue(), "What about tax?");
  assert.deepEqual((await saved()).filter((a) => a.at === "price").map((a) => a.text), [question]);

  // Expiry must leave a usable chat link and retain the unsaved draft on this clause.
  await context.clearCookies();
  const [tab, failed] = await Promise.all([
    context.waitForEvent("page"), page.waitForResponse("**/ask-here"),
    panel.getByRole("link", { name: "Ask Claude" }).click(),
  ]);
  assert.equal(failed.ok(), false);
  const prompt = new URL(tab.url()).searchParams.get("q")!;
  assert.ok(prompt.includes("What about tax?") && prompt.includes("If this question is in my YesDoc inbox"), prompt);
  await tab.close();
  await panel.getByText(/not saved to YesDoc/).waitFor();
  await page.keyboard.press("Escape");
  await icon("late").click();
  assert.equal(await field.inputValue(), "");
  await page.keyboard.press("Escape");
  await icon("price").click();
  assert.equal(await field.inputValue(), "What about tax?");
  assert.equal((await saved()).length, 2);

  // Phone: one icon per section heading, big enough to press, and the page never scrolls sideways.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on("pageerror", (error: Error) => problems.push(error.message));
  await small.goto(link);
  const dots = await small.locator(".ask-dot:visible").evaluateAll((all: any[]) => all.map((one) => [one.dataset.ask, one.offsetWidth, one.offsetHeight]));
  assert.deepEqual(dots, [["intro", 44, 44], ["price", 44, 44], ["stop", 44, 44]]);
  await small.locator("#ask-stop > .ask-dot").tap();
  const sheet = (await small.locator("#ask-panel").boundingBox())!;
  assert.deepEqual([sheet.x, sheet.width, Math.round(sheet.y + sheet.height)], [0, 390, 844]);
  assert.equal(await small.evaluate(() => document.documentElement.scrollWidth), 390);

  // The floating question must never cover a focused signing or change control.
  const questionPanel = small.locator("#ask-panel");
  const mobileQuestion = questionPanel.locator("textarea");
  await mobileQuestion.fill("Is a deposit refundable?");
  await small.keyboard.press("Shift+Tab");
  assert.equal(await questionPanel.locator("[data-ask-close]:focus").count(), 1);
  await small.keyboard.press("Shift+Tab");
  assert.equal(await questionPanel.isVisible(), false, "leaving backwards uncovers the signing button");
  assert.equal(await small.getByRole("button", { name: "Continue to sign" }).evaluate((button: HTMLElement) => document.activeElement === button), true);
  const questionIcon = small.locator("#ask-stop > .ask-dot");
  await questionIcon.focus();
  await small.keyboard.press("Enter");
  assert.equal(await mobileQuestion.inputValue(), "Is a deposit refundable?");
  await questionPanel.locator("a:visible").last().focus();
  await small.keyboard.press("Tab");
  assert.equal(await questionPanel.isVisible(), false, "leaving forwards uncovers the rest of the page");

  // On a sender's branded sheet each part is its own box, space above included. The icon still sits level with the words.
  await small.evaluate(() => document.body.classList.add("branded"));
  await small.waitForFunction(() => {
    const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top;
    return Math.abs(top("#ask-stop > h2") - top("#ask-stop > .ask-dot")) < 12;
  });
  assert.deepEqual(problems, []);
});
