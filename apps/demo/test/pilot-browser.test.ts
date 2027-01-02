import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { contrast, fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { sampleDoc } from "../src/draft-form.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryOAuth } from "../src/oauth.ts";

async function openSite(t: import("node:test").TestContext, origins: "local" | "split" | "hosted" = "local") {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pilot-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const from = "YesDoc <pilot@example.test>";
  const service = new SigningService({ store, sealKey: fileSealKey({ dir }), sender: mailCodeSender(mailer, { from }) });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const counts = { bytes: 2123456789, fileBytes: 1800000000, agreements: 7800, changes: 421, receipts: 255, interim: 270, invoices: 120, paid: 150 };
  const connectorUrl = origins === "split" ? base.replace("127.0.0.1", "localhost") : base;
  const app = createApp({
    connectorUrl: origins === "hosted" ? "https://yesdoc.dev" : connectorUrl,
    publicUrl: origins === "hosted" ? "https://yesdoc.app" : base,
    usage: async () => ({ totals: counts, month: counts, first: "2026-12-12", pdfStorage: true }),
    service, store, docs: memoryDocIndex(), businessKey: "pilot-local-only-test",
    pilot: true, accounts: memoryAccounts(), oauth: memoryOAuth(), demo: false, links: { mailer, from },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route: any) => [base, connectorUrl].some(origin => route.request().url().startsWith(origin + "/")) ? route.continue() : route.abort());
  const fits = async () => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
  };

  return { page, base, connectorUrl, fits, mailer, service };
}

test("the ChatGPT listing gets no agreement, private review link, prompt or referrer", async t => {
  const site = await openSite(t, "hosted");
  if (!site) return;
  const { page, base, fits, mailer, service } = site;
  const listing = "https://chatgpt.com/plugins/plugin_asdk_app_6b25b26e09e481919211e163e5e2d0a0?search=yesdoc";
  // All network traffic stays local. Intercept even the very first request in new tabs.
  const visits: string[] = [];
  await page.context().route("**/*", (route: any) => {
    visits.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<title>Listing</title>" });
  });
  async function checkLink(link: any) {
    assert.equal(await link.getAttribute("href"), listing);
    const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
    await popup.waitForLoadState();
    assert.equal(popup.url(), listing);
    assert.ok(await popup.evaluate(() => !window.opener && !document.referrer));
    await popup.close();
  }
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async (text: string) => { document.body.dataset.copied = text; },
    } });
  });
  await page.goto(base + "/?source=private-test");
  const launch = page.getByRole("link", { name: "Open in ChatGPT" });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await fits();
    assert.ok((await launch.boundingBox()).y < 600);
  }
  const copy = page.locator("[data-copy-example]");
  const next = page.locator("#copy-next");
  assert.ok(!await next.isVisible());
  await copy.click();
  await page.getByText("Copied", { exact: true }).waitFor();
  assert.match(await next.innerText(), /In ChatGPT, choose @YesDoc and paste/);
  await checkLink(next.getByRole("link", { name: "ChatGPT" }));
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await fits();
  }
  const prompt = await page.locator("body").getAttribute("data-copied");
  assert.ok(prompt.includes("Don’t save or send it.") && prompt.includes("Quote Erin"));
  assert.match(prompt, /fictional CAD quote.*example\.test/);
  assert.doesNotMatch(prompt, /private-test|https?:/);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error("Clipboard blocked"); }; });
  await copy.click();
  const fallback = page.getByLabel("Copy the example prompt");
  await fallback.waitFor();
  assert.equal(await fallback.inputValue(), prompt);
  assert.match(await next.innerText(), /^Copy the text above/);
  assert.ok(await fallback.evaluate((el: HTMLTextAreaElement) => document.activeElement === el && el.selectionEnd === el.value.length));
  // Do not show stale instructions if permission arrives after leaving a sample.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => new Promise<void>(resolve => {
      window.addEventListener("copied", () => resolve(), { once: true });
    });
  });
  await copy.click();
  await page.locator("[data-example='1']").click();
  await page.evaluate(() => window.dispatchEvent(new Event("copied")));
  assert.ok(!await next.isVisible());
  assert.ok(!await fallback.isVisible());
  await checkLink(launch);
  const { docId } = await service.create(sampleDoc("2026-12-01"));
  await page.goto(base + "/d/" + docId);
  await page.getByLabel("More review options").click();
  await page.getByRole("button", { name: "Get a private link" }).click();
  await page.locator('input[value*="/notes/"]').waitFor({ state: "attached" });
  await page.getByLabel("More review options").click();
  const review = await page.getByLabel("Open agreement link in ChatGPT").getAttribute("href");
  assert.equal(new URL(review).searchParams.get("q"), "https://yesdoc.app/d/" + docId);
  await checkLink(page.getByRole("link", { name: "Get YesDoc for ChatGPT" }));
  assert.deepEqual(visits, [listing, listing, listing]);
  assert.equal(mailer.sent.length, 0);
});

test("hosted setup keeps the chosen example through email sign-in and links to the same listing", async t => {
  const site = await openSite(t, "hosted");
  if (!site) return;
  const { page, base, fits, mailer } = site;
  const next = "/connect?example=renovation-quote";
  await page.goto(base + next);
  const link = page.getByRole("link", { name: "Open in ChatGPT" });
  const listing = await link.getAttribute("href");
  assert.match(listing, /^https:\/\/chatgpt\.com\/plugins\/plugin_asdk_app_/);
  await page.locator("input[name=email]").first().fill("buyer@example.test");
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.locator("[data-code]").waitFor();
  assert.equal(await link.count(), 0);
  await page.locator("[data-code]").fill(mailer.sent.at(-1)!.subject.slice(0, 6));
  await page.waitForURL(base + next);
  await page.locator('[data-provider="chatgpt"] summary').click();
  assert.equal(await link.getAttribute("href"), listing);
  assert.match(await page.locator(".say-this").first().inputValue(), /renovation-quote\.json/);
  await fits();
});

test("two origins, one account: a second assistant opens the original draft and sends one invite", async t => {
  const site = await openSite(t, "split");
  if (!site) return;
  const { page, base, connectorUrl, mailer, fits } = site;
  const redirect = "https://assistant.example/callback";
  await page.route(redirect + "**", (route: any) => route.fulfill({ body: "Connected" }));
  const email = "agreements+studio.management@example.test";
  const checkApproval = async (button: any) => {
    await fits();
    assert.equal(await page.locator(".app-new, .app-nav").count(), 0);
    const words = await page.locator("main").innerText();
    for (const term of [email, "assistant.example", "record payments or refunds", "cannot sign"]) assert.ok(words.includes(term), term);
    const bottom = await button.evaluate((b: HTMLElement) => b.getBoundingClientRect().bottom + scrollY);
    assert.ok(bottom <= 800, "Approval below the first screen at " + bottom);
    await page.setViewportSize({ width: 320, height: 640 });
    await fits();
    await page.setViewportSize({ width: 360, height: 800 });
  };
  await page.setViewportSize({ width: 360, height: 800 });
  const connect = async (client_name: string, first: boolean) => {
    const registered = await page.request.post(connectorUrl + "/oauth/register", {
      data: { client_name, redirect_uris: [redirect], token_endpoint_auth_method: "none" },
    });
    assert.equal(registered.status(), 201);
    const { client_id } = await registered.json();
    const verifier = randomBytes(32).toString("base64url");
    const request = new URLSearchParams({ client_id, redirect_uri: redirect, response_type: "code",
      state: "return+" + client_name, resource: connectorUrl + "/mcp", code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url") });
    await page.goto(connectorUrl + "/oauth/authorize?" + request);
    assert.equal(new URL(page.url()).origin, base);
    if (first) {
      await page.locator('input[name=email]').first().fill(email);
      await page.getByRole("button", { name: "Email me a code" }).click();
      await page.locator("[data-code]").fill(mailer.sent.at(-1)!.subject.slice(0, 6));
      const approve = page.getByRole("button", { name: "Connect " + client_name });
      await checkApproval(approve);
      await approve.click();
    } else {
      assert.ok(await page.getByText(email, { exact: true }).isVisible());
      const allow = page.locator('button[value=allow]');
      await checkApproval(allow);
      assert.ok(await page.locator('button[value=deny]').isVisible());
      assert.ok(await page.locator('button[value=switch]').isVisible());
      await allow.click();
    }
    await page.waitForURL(redirect + "**");
    const back = new URL(page.url()).searchParams;
    assert.equal(back.get("state"), "return+" + client_name);
    const token = await page.request.post(connectorUrl + "/oauth/token", { form: {
      client_id, grant_type: "authorization_code", code: back.get("code")!, code_verifier: verifier, redirect_uri: redirect,
    } });
    assert.equal(token.status(), 200);
    const { access_token } = await token.json();
    return async (name: string, args = {}) => {
      const reply = await page.request.post(connectorUrl + "/mcp", {
        headers: { authorization: "Bearer " + access_token },
        data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      });
      assert.equal(reply.status(), 200);
      const { result } = await reply.json();
      assert.ok(!result.isError, result.content[0]?.text);
      return result.structuredContent;
    };
  };
  const one = await connect("Claude", true);
  const { draftId } = await one("start_draft", { fields: {
    title: "Cedar fence", currency: "CAD", from: { name: "Meridian Fence Systems" }, to: { name: "Sam" },
    signers: [{ id: "sam", name: "Sam", email: "sam@example.test" }],
  } });
  await one("edit_draft", { draftId, moves: [{ op: "add_part", part: { kind: "lines", id: "work",
    items: [{ id: "cedar", text: "Cedar fence", qty: 1, unitCents: 495000 }] } }] });
  const two = await connect("ChatGPT", false);
  const reference = (await one("get_schema")).connection.reference;
  assert.ok(reference);
  assert.equal((await two("get_schema")).connection.reference, reference);
  const draft = await two("read_draft", { draftId });
  assert.equal(draft.accountCopy, true);
  assert.ok(!JSON.stringify(draft).includes(email), "the AI sees the account destination without the private address");
  const { rev } = draft;
  const send = { draftId, rev, to: ["sam@example.test"], totalCents: 495000 };
  const sent = await two("send_document", send);
  assert.ok(sent.sent);
  assert.equal((await two("send_document", send)).alreadySent, true);
  assert.deepEqual(mailer.sent.filter(m => m.to === "sam@example.test").map(m => m.subject), ["Meridian Fence Systems sent you Cedar fence"]);
  const recipient = await page.context().browser().newPage();
  await recipient.goto(sent.link);
  assert.ok(await recipient.getByRole("heading", { name: "Cedar fence", exact: true }).isVisible());
  const { service } = site;
  const { n } = await service.freeze(sent.documentId, 1);
  const { challengeId } = await service.requestCode(sent.documentId, n);
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  const before = mailer.sent.length;
  await service.sign(sent.documentId, { challengeId, code, agree: true, typedName: "Sam",
    mark: [[[8, 8], [120, 60], [200, 15]]] });
  const copies = mailer.sent.slice(before).filter(m => m.attachments?.length);
  assert.deepEqual(copies.map(m => m.to), ["sam@example.test", email]);
  assert.equal(copies[1]!.subject, "Sam signed your agreement");
  assert.ok(copies[1]!.html!.includes("View signed agreement"));
  const sealed = await service.sealedPdf(sent.documentId, n);
  for (const copy of copies) assert.deepEqual(Buffer.from(copy.attachments![0]!.content), Buffer.from(sealed));
  assert.equal(copies[0]!.replyTo, undefined);
  assert.ok(!JSON.stringify(await service.version(sent.documentId, n)).includes(email));
  assert.ok(![copies[0]!.text, copies[0]!.html].join("").includes(email));
  for (const suffix of ["", "/doc.json", "/record.json"]) {
    const res = await recipient.request.get(sent.link + suffix);
    assert.equal(res.status(), 200);
    assert.ok(!(await res.text()).includes(email));
  }
  await page.goto(base + "/business/d/" + sent.documentId);
  const history = await page.locator("#copies").textContent();
  assert.ok(history.includes(email) && history.includes("Mail service accepted"));
  await recipient.close();

  // Two authorizations from the same app must stay distinguishable on a
  // phone, even when the clock shows the same minute for both of them.
  await connect("ChatGPT", false);
  await page.goto(base + "/business/account");
  await page.setViewportSize({ width: 320, height: 700 });
  const grants = page.locator(".grant").filter({ has: page.getByText("ChatGPT", { exact: true }) });
  assert.equal(await grants.count(), 2);
  await page.locator(".acct-section details summary").click();
  await fits();
  const fields = page.locator(".acct-id strong, .grant .row-sub, .connect-address code");
  assert.ok(await fields.evaluateAll((els: HTMLElement[]) =>
    els.length >= 5 && els.every(el => el.scrollWidth <= el.clientWidth + 1)), "show the address, service URL and session details in full");
  const sessions = await grants.locator(".row-sub").allTextContents();
  assert.notEqual(sessions[0], sessions[1]);
  await grants.first().getByRole("button", { name: "Disconnect" }).click();
  await page.waitForURL(base + "/business/account?did=disconnected");
  assert.equal(await grants.count(), 1);
  assert.equal((await two("get_schema")).connection.reference, reference, "the other session keeps access");
  assert.equal((await one("get_schema")).connection.reference, reference);
});

test("guided setup checks the selected provider, handles a failed check and keeps the task", async t => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, fits, mailer } = site;
  await page.goto(base + "/connect?task=pdf");
  await page.locator('input[name=email]').first().fill("erin@example.test");
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.locator("[data-code]").fill(mailer.sent.at(-1)!.subject.slice(0, 6));
  await page.waitForURL(base + "/connect?task=pdf");
  assert.equal(await page.locator(".connect-next a").getAttribute("href"), "/business/upload");
  const reference = await page.locator("[data-setup]").getAttribute("data-reference");
  let checks = 0;
  await page.route("**/connect/status.json", (route: any) => {
    checks++;
    if (checks === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { reference, connections: [{ mark: "claude", name: "Claude", id: "unrelated" },
      { mark: "chatgpt", name: "ChatGPT", id: "requested" }] } });
  });
  const host = page.locator('[data-provider="chatgpt"]');
  await host.locator("summary").click();
  await host.locator("[data-retry]").click({timeout: 10000});
  await host.getByText(/ChatGPT authorized/).waitFor({timeout: 10000});
  assert.equal(checks, 2);
  await fits();
  // Reopening the instructions should confirm the new grant again, not
  // tell the same person to wait for another connection.
  await host.locator("summary").click();
  await host.locator("[data-connect-wait]:empty").waitFor({ state: "attached" });
  await host.locator("summary").click();
  await host.getByText(/ChatGPT authorized/).waitFor({ timeout: 6000 });
  assert.equal(checks, 3);
  await page.getByRole("button", { name: "Use another account" }).click();
  await page.waitForURL(base + "/business/signin");
  assert.ok((await page.context().cookies()).some((c: { value: string }) => decodeURIComponent(c.value) === "/connect?task=pdf"));
});

test("an owner can open the private signup list on a phone and desktop", async t => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, fits, mailer } = site;
  const post = (path: string, form: Record<string, string>) => page.request.post(base + path, {
    form, headers: { origin: base }, maxRedirects: 0,
  });
  const email = "subscriptions-for-our-western-canada-construction-team@example.test";
  await post("/pilot", { email });
  const joined = await post("/pilot", { email, code: mailer.sent[0]!.subject.slice(0, 6) });
  assert.equal(joined.status(), 303);
  assert.equal((await post("/business/signin", { key: "pilot-local-only-test" })).status(), 303);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + "/business");
    await page.getByRole("link", { name: "Pilot signups" }).click();
    await page.getByText(email, { exact: true }).waitFor();
    await fits();
    await page.getByRole("link", { name: "Seal usage" }).click();
    await page.getByText("Paid sealing is off.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("cell", { name: "2.12 GB" }).count(), 2);
    assert.equal(await page.getByRole("cell", { name: "1.80 GB" }).count(), 2);
    assert.equal(await page.getByRole("cell", { name: "323.46 MB" }).count(), 2);
    assert.ok(await page.getByText("private file storage", { exact: true }).isVisible());
    await fits();
  }
  assert.equal(mailer.sent.length, 1);
});

test("a visitor can verify the sample locally and a modified file never gets the example result", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { base, page, fits } = site;
  const requests: string[] = [];
  page.on("request", (req: any) => requests.push(req.method() + " " + req.url()));
  await page.goto(base + "/trust");
  await page.locator('a[href="/check?sample=1"]').first().click();
  const result = page.locator("#result");
  await result.getByText("The seal is intact.", {exact:true}).waitFor();
  assert.match(await result.innerText(), /sample certificate/);
  assert.equal(page.url(), base + "/check");
  assert.ok(!requests.some(url => url.includes("/check/lookup")));
  await fits();
  const buffer = readFileSync(new URL("../public/sample.pdf", import.meta.url));
  let resume!: () => void;
  const slowLookup = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/check/lookup?*", async (route: any) => {
    await slowLookup;
    await route.fulfill({json:{ found: false }});
  });
  buffer[7] = buffer[7] === 55 ? 54 : 55;
  await page.locator("[data-file]").setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer });
  await result.getByText("The seal is broken.", {exact:true}).waitFor();
  assert.doesNotMatch(await result.innerText(), /sample certificate/);
  assert.match(await result.innerText(), /Looking up signing record/);
  assert.ok(requests.every(url => url.startsWith("GET ")));
  assert.ok(requests.some(url => /check\/lookup\?sha256=[a-f0-9]{64}$/.test(url)));
  await page.getByRole("button", {name:"Check the sample"}).click();
  await result.getByText("The seal is intact.", {exact:true}).waitFor();
  const finished = page.waitForResponse(/check\/lookup/);
  resume();
  await finished;
  await page.waitForLoadState("networkidle");
  assert.match(await result.innerText(), /sample certificate/);
  assert.doesNotMatch(await result.innerText(), /No matching file/);
  await fits();
});

test("buyers can go from the pilot to payment records and verification before making an account", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, fits, mailer } = site;
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + "/pricing");
    const join = page.locator("main").getByRole("link", { name: /Join the free pilot/ }).first();
    assert.equal(await join.getAttribute("href"), "/pilot");
    await fits();
    await page.getByText("How do payments work?", { exact: true }).click();
    await page.getByRole("link", { name: "See what a receipt confirms" }).click();
    await page.waitForURL(base + "/trust#payments");
    await page.locator("#payments").waitFor();
    await page.getByRole("link", { name: "PDF checks", exact: true }).click();
    await page.locator("#verification summary").first().click();
    assert.match(await page.locator("#verification").innerText(), /self-issued certificate/);
    await fits();
    await page.goto(base + "/pricing");
    await join.click();
    await page.waitForURL(base + "/pilot");
    assert.equal(await page.getByRole("textbox", { name: "Work email" }).inputValue(), "");
  }
  assert.equal(mailer.sent.length, 0);
});

test("on mobile, See pricing and Solo lead to a verified pilot signup and the sender workspace", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, fits, mailer } = site;
  await page.goto(base + "/");
  await page.getByRole("link", { name: "See pricing", exact: true }).click();
  await page.waitForURL(base + "/pricing");
  await fits();
  const solo = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Solo", exact: true }) });
  await solo.getByRole("link", { name: /Join the free pilot/ }).click();
  await page.waitForURL(base + "/pilot?plan=solo");
  await fits();
  const email = "jess@hey.example.test";
  const form = page.locator("main form:not([hidden])");
  const submit = async (status: number) => {
    const response = page.waitForResponse((res: any) => res.url() === base + "/pilot?plan=solo" && res.request().method() === "POST");
    await form.getByRole("button", { name: /Send me a code|Join the free pilot/ }).click();
    assert.equal((await response).status(), status);
  };
  await form.locator("input[name=email]").fill(email);
  await submit(200);
  const verification = form.locator("input[name=code]");
  await verification.waitFor();
  const resend = form.getByRole("button", { name: "Send a new code" });
  assert.ok(await resend.isVisible());
  const retry = page.waitForResponse(base + "/pilot?plan=solo");
  await resend.click();
  assert.equal((await retry).status(), 200);
  assert.equal(mailer.sent.length, 2);
  assert.equal(page.url(), base + "/pilot?plan=solo");
  assert.equal(await form.getByRole("link", { name: "Change email" }).getAttribute("href"), "/pilot?plan=solo");
  await fits();
  const message = mailer.sent.at(-1)!;
  assert.equal(message.to, email);
  const digits = /^\d{6}\b/.exec(message.subject);
  assert.ok(digits);
  const progress = form.getByRole("checkbox", { name: /Let the founder/ });
  assert.equal(await progress.isChecked(), false);
  await progress.check();
  await verification.fill(digits[0]);
  await submit(303);
  await page.waitForURL(base + "/pilot");
  await fits();
  const confirmation = page.getByRole("main");
  assert.ok((await confirmation.innerText()).includes(email));
  await confirmation.getByRole("link", { name: "Connect your AI" }).click();
  await page.waitForURL(base + "/connect");
  await page.setViewportSize({ width: 320, height: 710 });
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async () => { throw Error("Unavailable"); } },
  }));
  for (const provider of ["ChatGPT", "Claude", "Claude Code", "Grok", "Another AI"]) {
    await page.locator(".connect-pick summary").filter({ hasText: new RegExp(provider + "$") }).click();
    const field = page.locator(".connect-pick [open] :is(input, textarea)");
    const command = provider === "Claude Code" ? "claude mcp add --transport http yesdoc " : "";
    assert.equal(await field.inputValue(), command + base + "/mcp");
    assert.ok(await field.evaluate((el: HTMLTextAreaElement) =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), provider + " shows the full address");
    await page.locator(".connect-pick [open] [data-copy]").click();
    assert.equal(await field.evaluate((el: HTMLTextAreaElement) =>
      el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length), true);
    await fits();
  }
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async (text: string) => { document.body.dataset.copied = text; } },
  }));
  const starter = page.locator(".connect-next");
  await starter.getByRole("button", { name: "Copy" }).click();
  await starter.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.locator("body").getAttribute("data-copied"), await starter.locator("textarea").inputValue());
  await page.getByRole("link", { name: "Continue in your browser" }).click();
  await page.waitForURL(base + "/business/build");
  assert.equal(await page.locator("#first-job").count(), 0, "an install without a model only offers the connector and manual paths");
  await fits();
  await page.goto(base + "/pilot");
  await confirmation.locator('a[href="/business/build"], a[href="/business"]').first().click();
  await page.waitForURL((url: URL) => url.pathname === "/business" || url.pathname.startsWith("/business/build"));
  await page.getByRole("link", { name: /Write a proposal/ }).click();
  await page.getByRole("link", { name: "Write it as parts" }).click();
  await page.getByRole("link", { name: "Use the proposal form" }).click();
  assert.equal(page.url(), base + "/business/new?form=1");
  assert.ok(await page.getByRole("heading", { name: "Write it yourself" }).isVisible());
  await page.setViewportSize({ width: 320, height: 680 });
  for (const [path, name] of [["/business/new?form=1", "title"], ["/business/bookkeeping", "month"], ["/business/brand", "site"]]) {
    await page.goto(base + path);
    await fits();
    const size = await page.locator(`input[name="${name}"]`).first().evaluate((el: HTMLElement) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(size >= 16, name + " has full-size text on a phone");
  }
  const preview = page.locator(".brand-preview .preview");
  for (const selector of [".item.off .amount", ".badge"]) {
    const colour = await preview.locator(selector).first().evaluate((el: HTMLElement) => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.fillStyle = getComputedStyle(el).color;
      return ctx.fillStyle;
    });
    assert.ok(contrast(colour, "#ffffff") >= 4.5, selector + " readable on white");
  }
  const login = await page.request.post(base + "/business/signin", {
    form: { key: "pilot-local-only-test" }, headers: { origin: base }, maxRedirects: 0,
  });
  assert.equal(login.status(), 303);
  await page.goto(base + "/business/analytics");
  await page.getByText(email, { exact: true }).waitFor();
  await fits();
  assert.equal(mailer.sent.length, 2, "checking progress must not email the pilot");
});

test("a pilot can paste the verification code from the email without losing any digits", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, mailer } = site;
  await page.goto(base + "/pilot");
  await page.getByLabel("Work email").fill("shop@local.example.test");
  await page.getByRole("button", { name: "Send me a code" }).click();
  const code = page.getByLabel("Verification code");
  await code.focus();
  const message = mailer.sent[0]!;
  const digits = message.subject.slice(0, 6);
  const grouped = digits.slice(0, 3) + " " + digits.slice(3);
  await page.keyboard.insertText("    " + grouped);
  const response = page.waitForResponse((res: any) => res.url() === base + "/pilot" && res.request().method() === "POST");
  await page.getByRole("button", { name: "Join the free pilot" }).click();
  assert.equal((await response).status(), 303);
  await page.getByRole("heading", { name: /in the pilot/ }).waitFor();
  assert.match(message.subject, /^\d{6} is your YesDoc code$/);
  assert.equal(message.text.split("\n")[0], "Your YesDoc pilot code is " + digits);
});

test("a pilot can still use their latest code when the next email request is throttled", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { page, base, fits, mailer } = site;
  const url = base + "/pilot?plan=business";
  const email = "owner@hey.example.test";
  for (let n = 0; n < 5; n++) {
    assert.equal((await page.request.post(url, { form: { email } })).status(), 200);
  }
  await page.goto(url);
  await page.getByLabel("Work email").fill(email);
  const throttled = page.waitForResponse(url);
  await page.getByRole("button", { name: "Send me a code" }).click();
  assert.equal((await throttled).status(), 429);
  assert.equal(mailer.sent.length, 5);
  assert.equal(page.url(), url);
  await fits();
  const code = page.getByLabel("Verification code");
  assert.ok(await code.isVisible(), "the existing code can be entered without asking for another");
  await code.fill(/\b\d{6}\b/.exec(mailer.sent.at(-1)!.subject)![0]!);
  await page.getByRole("button", { name: "Join the free pilot" }).click();
  await page.waitForURL(base + "/pilot");
  assert.match(await page.getByRole("main").innerText(), /You’re in the pilot/);
  assert.equal(mailer.sent.length, 5);
});

test("a contractor joining on a phone can review a quote in their own trade before any client mail", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { base, page, fits, mailer } = site;
  const owner = "morgan@service.example.test";
  await page.goto(base + "/contractors");
  const pilot = "/pilot?start=quote";
  for (const entry of ["header .begin", ".tourEnd a", ".startActions .action"])
    assert.equal(await page.locator(entry).getAttribute("href"), pilot);
  await page.locator("header .begin").click();
  await page.getByLabel("Work email").fill(owner);
  await page.getByRole("button", { name: "Send me a code" }).click();
  assert.equal(await page.getByRole("link", { name: "Change email" }).getAttribute("href"), pilot);
  const resent = page.waitForResponse(base + pilot);
  await page.getByRole("button", { name: "Send a new code" }).click();
  assert.equal((await resent).status(), 200);
  await page.getByLabel("Verification code").fill(/\b\d{6}\b/.exec(mailer.sent.at(-1)!.subject)![0]!);
  await page.getByRole("button", { name: "Join the free pilot" }).click();
  await page.getByRole("heading", { name: /in the pilot/ }).waitFor();
  assert.equal(page.url(), base + pilot);
  await fits();
  assert.equal(await page.getByRole("link", { name: "Sign in", exact: true }).count(), 0);
  assert.ok(await page.locator("header").getByRole("link", { name: "Agreements" }).isVisible());
  assert.ok(await page.locator('main a[href="/connect"]').isVisible());
  await page.getByRole("link", { name: "Start a quote" }).click();
  await page.waitForURL(base + "/business/trades");
  await fits();
  const input = (name: string) => page.locator('input[name="' + name + '"]');
  assert.equal(await input("title").inputValue(), "Job quote");
  assert.equal(await input("i0_text").inputValue(), "");
  assert.equal(await input("from_email").inputValue(), "");
  const price = await input("i0_price").boundingBox();
  assert.ok(price && price.y + price.height < 844, "the first price fits on the initial phone screen");
  assert.equal(await page.getByRole("button", { name: "Fencing" }).isVisible(), false);
  const examples = page.getByText("Examples", { exact: true });
  await examples.click();
  const starter = await page.getByRole("button", { name: "Fencing" }).boundingBox();
  assert.ok(starter && starter.height >= 40);
  await examples.click();
  await page.getByText("Deposit and balance", { exact: true }).click();
  const fields = {
    site: "12 Example Lane", start: "2028-05-01", finish: "2028-05-02", from_name: "Example Eaves",
    to_name: "Alex Taylor", signer_email: "alex@client.example.test", i0_text: "Replace eavestroughs", i0_price: "1800",
    deposit: "20", balance: "2028-05-02",
  };
  for (const [name, value] of Object.entries(fields)) await input(name).fill(value);
  await page.getByRole("button", { name: "Add more lines" }).click();
  await input("i1_price").fill("950");
  await page.getByRole("button", { name: "Review quote" }).click();
  await page.getByRole("alert").filter({ hasText: /line 2/i }).waitFor();
  assert.equal(await input("i1_price").inputValue(), "950");
  await input("i1_price").clear();
  await page.getByRole("button", { name: "Review quote" }).click();
  await page.waitForURL(/\/business\/proposed\/web-/);
  await fits();
  const review = await page.getByRole("main").innerText();
  assert.ok(review.includes("Your signed copy") && review.includes("Account email"));
  for (const item of [fields.signer_email, owner, fields.i0_text, "$360.00", "$1,440.00"]) assert.ok(review.includes(item), item);
  assert.ok(await page.getByRole("button", { name: "Send to the client" }).isVisible());
  assert.deepEqual(mailer.sent.map(m => m.to), [owner, owner]);
});

test("PDF pilot signup goes straight to Form Studio and unknown destinations are discarded", async (t) => {
  const site = await openSite(t);
  if (!site) return;
  const { base, page, fits, mailer } = site;
  await page.goto(base + "/pdf");
  await page.locator("header .begin").click();
  assert.equal(page.url(), base + "/pilot?start=pdf");
  await page.getByLabel("Work email").fill("owner@forms.example.test");
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("Verification code").fill(/\b\d{6}\b/.exec(mailer.sent[0]!.subject)![0]!);
  await page.getByRole("button", { name: "Join the free pilot" }).click();
  await page.getByRole("link", { name: "Upload a PDF" }).click();
  await page.locator("form[data-upload]").waitFor();
  assert.equal(await page.locator('main a[href="/business/trades"]').count(), 0);
  assert.doesNotMatch(await page.getByRole("main").innerText(), /Alberta home project/i);
  await fits();
  await page.goto(base + "/pilot?start=https://elsewhere.test");
  assert.equal(await page.locator("main .action").getAttribute("href"), "/business/build");
  assert.doesNotMatch(await page.content(), /elsewhere\.test/);
  assert.equal(mailer.sent.length, 1);
});
