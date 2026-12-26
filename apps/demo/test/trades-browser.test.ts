import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, sha256, SigningService, SqliteStore } from "@yesdoc/core";
import { createApp } from "../src/app.ts";
import { sqliteDocIndex } from "../src/docs.ts";

test("a contractor saves tax settings, downloads monthly and job records and edits an extra before sending", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const home = mkdtempSync(join(tmpdir(), "yesdoc-trades-"));
  const store = new SqliteStore(":memory:");
  const docs = sqliteDocIndex(store.db);
  const server = createServer();
  t.after(() => {
    server.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const now = () => new Date("2026-12-09T19:30:00Z");
  const mailer = memoryMailer();
  const from = "YesDoc <office@example.test>";
  const service = new SigningService({ store, now, sealKey: fileSealKey({ dir: home }), sender: mailCodeSender(mailer, { from }) });
  const businessKey = "trades-browser-local-only";
  server.on("request", createApp({ service, store, docs, businessKey, publicUrl: base, now, demo: false, links: { mailer, from } }));

  const { docId } = await service.create({
    yesdoc: 1, title: "Interior painting", date: "2026-12-09", currency: "CAD",
    from: { name: "West End Painting" }, to: { name: "Lee Martin-Santiago de Villanueva" },
    signers: [{ id: "client", name: "Lee Martin-Santiago de Villanueva", email: "lee@example.test" }],
    tax: { bps: 500, label: "GST", number: "000000000 RT0001" },
    parts: [
      { kind: "lines", id: "work", items: [{ id: "paint", text: "Paint four bedrooms", qty: 4, unitCents: 50000 }] },
      { kind: "schedule", id: "payments", title: "Payments", steps: [
        { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
        { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
      ] },
    ],
  });
  await docs.add(docId, now().toISOString());
  const { n } = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, n);
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  const signed = await service.sign(docId, { challengeId, code, agree: true, typedName: "Lee Martin-Santiago de Villanueva", mark: [[[5, 9], [110, 70], [250, 25]]] });
  const deposit = await service.payStep(docId, "deposit", { method: "e-transfer" });
  const mailCount = mailer.sent.length;

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const desktop = { width: 1366, height: 900 };
  const mobile = { width: 390, height: 844 };
  const page = await browser.newPage({ viewport: mobile, reducedMotion: "reduce", acceptDownloads: true });
  page.setDefaultTimeout(8000);
  await page.route("**/*", (route: any) => route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
  const images = process.env.YESDOC_TRADES_SHOTS === "1" ? mkdtempSync(join(tmpdir(), "yesdoc-trades-layout-")) : undefined;
  if (images) t.diagnostic("Fictional job screenshots in " + images);
  const inspect = async (name: string) => {
    for (const viewport of [desktop, mobile]) {
      await page.setViewportSize(viewport);
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      if (images) await page.screenshot({ path: join(images, name + "-" + viewport.width + ".png"), fullPage: true });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, `${name} overflows ${viewport.width}px viewport by ${overflow}px`);
    }
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  const input = (name: string) => page.locator(`input[name="${name}"]`);
  await page.goto(base + "/business/signin");
  await input("key").fill(businessKey);
  await button("Sign in").click();
  await page.waitForURL(base + "/business");
  // The account link must be reachable on a phone turned sideways.
  await page.setViewportSize({ width: 640, height: 320 });
  const toggle = page.locator(".app-menu summary");
  await toggle.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".app-nav-phone");
  assert.ok(await menu.evaluate((el: HTMLElement) => el.getBoundingClientRect().bottom <= innerHeight));
  for (let i = 0; i < await menu.locator("a").count(); i++) await page.keyboard.press("Tab");
  await menu.locator(".app-account:focus").waitFor();
  assert.ok(await menu.locator(".app-account").evaluate((el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  }));
  await page.keyboard.press("Tab");
  assert.equal(await menu.isVisible(), false, "the menu closes when focus moves back to the page");
  await page.setViewportSize(mobile);
  await toggle.click();
  await page.keyboard.press("Escape");
  assert.equal(await menu.isVisible(), false);
  await toggle.click();
  await link("Bookkeeping").click();
  await page.waitForURL(base + "/business/bookkeeping");
  await input("business").fill("West End Painting Ltd.");
  await input("tax_label").fill("GST");
  await input("tax").fill("5");
  await input("tax_number").fill("000000000 RT0002");
  await button("Save details").click();
  await page.getByText("Details saved.", { exact: true }).waitFor();
  await inspect("bookkeeping");
  assert.equal(await input("month").inputValue(), "2026-12");
  const [csvDownload] = await Promise.all([page.waitForEvent("download"), button("Download CSV").click()]);
  assert.equal(csvDownload.suggestedFilename(), "yesdoc-2026-12.csv");
  const csv = readFileSync(await csvDownload.path(), "utf8");
  assert.match(csv, /"step\.paid"/);
  assert.match(csv, /"525\.00"/);
  assert.ok(csv.includes(deposit.sealed));
  assert.ok(!csv.includes(docId) && !csv.includes("lee@example.test"));
  await link("trade quote").click();
  assert.equal(await input("title").inputValue(), "Job quote");
  const quote = page.getByRole("main");
  const expand = async (name: string) => {
    const summary = quote.getByText(name, { exact: true });
    if (!await summary.evaluate((el: HTMLElement) => (el.parentElement as HTMLDetailsElement).open)) await summary.click();
  };
  const example = async (name: string) => {
    await expand("Examples");
    await button(name).click();
  };
  await inspect("quote-start");
  assert.doesNotMatch(await quote.innerText(), /Working on an Alberta home|Check contract requirements/i);
  assert.equal(await quote.locator('a[href="/business/upload"]').count(), 0);
  await expand("Terms and notices");
  const notices = quote.getByRole("textbox", { name: /^Notices\b/ });
  const help = quote.getByText("Notices for Alberta home projects", { exact: true });
  assert.equal(await notices.count(), 1);
  assert.ok((await notices.boundingBox())!.y < (await help.boundingBox())!.y);
  const checklist = quote.getByRole("link", { name: /Alberta contract checklist/ });
  assert.equal(await checklist.isVisible(), false);
  await help.click();
  assert.equal(await checklist.isVisible(), true);
  assert.match(await quote.innerText(), /cancellation notice/i);
  assert.equal(await page.locator("[data-unsaved]").isVisible(), false);
  await example("Interior painting");
  await page.getByText(/Name the rooms/).waitFor();
  await inspect("trade-quote");
  const unsaved = page.getByRole("status").getByText("Unsaved changes.", { exact: true });
  assert.equal(await unsaved.isVisible(), false);
  await input("site").fill("23 Sample Street, Edmonton");
  await input("site").press("Enter");
  assert.equal(await input("title").inputValue(), "Interior painting quote");
  assert.equal(await unsaved.isVisible(), true);
  const leave = page.waitForEvent("dialog").then(async (dialog: any) => {
    await dialog.dismiss();
    return dialog.type();
  });
  await page.evaluate(() => history.back());
  assert.equal(await leave, "beforeunload");
  assert.equal(await input("site").inputValue(), "23 Sample Street, Edmonton");
  await input("to_name").fill("Jean Example");
  await input("i0_price").fill("2000");
  await expand("Terms and notices");
  await notices.fill("Call the office before accessing the site.");
  await example("Flooring");
  assert.equal(await input("title").inputValue(), "Flooring quote");
  assert.equal(await input("i0_text").inputValue(), "Flooring supply and installation");
  assert.equal(await input("site").inputValue(), "23 Sample Street, Edmonton");
  assert.equal(await input("to_name").inputValue(), "Jean Example");
  assert.equal(await input("i0_price").inputValue(), "2000");
  assert.equal(await notices.inputValue(), "Call the office before accessing the site.");
  assert.equal(await unsaved.isVisible(), true);
  await expand("Quote title, date and opening note");
  await input("title").fill("Custom floor quote");
  await input("i0_text").fill("Install maple flooring");
  await button("Add more lines").click();
  await input("i1_text").fill("Sweep and remove packaging");
  await quote.getByText("Client choices", { exact: true }).nth(1).click();
  await page.locator("select[name=i1_kind]").selectOption("optional");
  await input("i1_price").fill("50");
  await example("Interior painting");
  assert.equal(await input("title").inputValue(), "Custom floor quote");
  assert.equal(await input("i0_text").inputValue(), "Install maple flooring");
  assert.equal(await input("i1_text").inputValue(), "Sweep and remove packaging");
  assert.equal(await page.locator("select[name=i1_kind]").inputValue(), "optional");
  assert.ok(await input("i1_on").isVisible());
  assert.doesNotMatch(page.url(), /Jean|Sample/);
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /Jean|Sample/);
  await example("Flooring");
  await input("start").fill("2027-03-01");
  await input("finish").fill("2027-03-04");
  await input("signer_email").fill("jean@example.test");
  await expand("Your business and tax");
  await input("from_email").fill("office@example.test");
  await expand("Deposit and balance");
  await input("deposit").fill("25");
  await input("balance").fill("2027-03-04");
  await expand("Business signature");
  await input("business_signer").fill("Terry Hall");
  const countBeforeReview = mailer.sent.length;
  await expand("Quote title, date and opening note");
  await input("title").clear();
  await quote.getByText("Quote title, date and opening note", { exact: true }).click();
  await button("Review quote").click();
  assert.ok(await input("title").isVisible(), "a missing required field reopens its section");
  await input("title").fill("Custom floor quote");
  await input("title").press("Enter");
  await page.waitForURL(/\/business\/proposed\//);
  await inspect("quote-review");
  assert.equal(mailer.sent.length, countBeforeReview);
  assert.ok((await page.locator("body").innerText()).includes("$525.00"));
  assert.match(await page.locator("body").innerText(), /Call the office before accessing the site\./);
  await page.goto(base + "/business/bookkeeping");
  await link("proposal form").click();
  assert.equal(await input("from_name").inputValue(), "West End Painting Ltd.");
  assert.equal(await input("tax_number").inputValue(), "000000000 RT0002");
  await page.setViewportSize(desktop);
  await link("Bookkeeping").click();
  await link("signed agreement").click();
  await page.getByRole("link", { name: /Interior painting/ }).click();
  await page.waitForURL(base + "/business/d/" + docId);
  await inspect("signed");
  const [zip] = await Promise.all([page.waitForEvent("download"), link("Download job records").click()]);
  assert.match(zip.suggestedFilename(), /^job-[a-f0-9]{24}\.zip$/);
  const file = await zip.path();
  const unzip = (name: string) => execFileSync("unzip", ["-p", file, name]);
  assert.equal(sha256(unzip("agreements/version-1.pdf")), signed.sealed);
  assert.equal(sha256(unzip("receipts/receipt-1.pdf")), deposit.sealed);
  assert.equal(unzip("ledger.csv").toString(), csv);
  await page.locator("#copies > summary").click();
  await page.getByText(/Mail service accepted/).first().waitFor();
  await page.getByText("Record a paper handoff", { exact: true }).click();
  await inspect("copy-history");
  await page.setViewportSize({ width: 320, height: 800 });
  const controls = await page.evaluate(() => {
    const copies = document.querySelector("#copies")!.getBoundingClientRect();
    const resend = document.querySelector("#copies [value=resend]")!.getBoundingClientRect();
    const help = document.querySelector('a[href="/support#privacy-help"]')!.getBoundingClientRect();
    return { fits: resend.left >= copies.left && resend.right <= copies.right, tapHeight: help.height };
  });
  assert.ok(controls.fits, "A long signer name must fit inside Signed copies");
  assert.ok(controls.tapHeight >= 24, "The wrong-recipient help link needs space to tap");
  await page.setViewportSize(mobile);

  await link("Propose a change").click();
  await input("description").fill("Paint the hallway trim");
  await input("amount").fill("400");
  await inspect("add-work");
  await button("Review change").click();
  await button("Send change order").waitFor();
  const totals = page.locator(".extra-totals");
  for (const amount of ["$2,100.00", "$400.00", "$20.00", "$2,520.00", "$525.00", "$1,995.00"]) {
    assert.ok((await totals.innerText()).includes(amount), amount);
  }
  await inspect("preview");
  await button("Edit").click();
  await button("Review change").waitFor();
  assert.equal(await input("description").inputValue(), "Paint the hallway trim");
  assert.equal(Number(await input("amount").inputValue()), 400);
  await input("amount").fill("500");
  await button("Review change").click();
  const value = (heading: string) => totals.locator("div").filter({ hasText: heading }).locator("dd").innerText();
  assert.equal(await value("Proposed total"), "$2,625.00");
  assert.equal(await value("Remaining if signed"), "$2,100.00");
  assert.equal(mailer.sent.length, mailCount);
  assert.equal((await service.state(docId)).change, undefined);
  assert.equal((await service.version(docId, 1)).taxNumber, "000000000 RT0001");
  assert.equal(sha256(await service.sealedPdf(docId)), signed.sealed);

  await service.ask(docId, { signerId: "client", text: "Can we shift the start date?" });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(base + "/business");
  await page.getByRole("link", { name: /Needs attention/ }).click();
  await page.getByRole("searchbox").fill("Lee Martin");
  await button("Search").click();
  await page.waitForURL(/show=attention.*q=Lee/);
  // A stable scrollbar gutter can make the content narrower than the viewport.
  // Check how far someone can actually scroll sideways.
  const sideways = await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo({ left: document.documentElement.scrollWidth, behavior: "instant" });
    return window.scrollX;
  });
  assert.equal(sideways, 0, "The filtered agreements list must fit the available phone width");
  const request = page.getByRole("link", { name: /Interior painting.*Review request/ });
  assert.match(await request.innerText(), /\$1,575\.00 CAD remaining/);
  await request.click();
  await page.waitForURL(base + "/business/d/" + docId + "#asks");
  await page.locator("#asks").getByText("Can we shift the start date?").waitFor();
  assert.equal(mailer.sent.length, mailCount);
});
