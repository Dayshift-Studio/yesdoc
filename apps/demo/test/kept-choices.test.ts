// What a client picks and types must survive a reload: the price on the page
// may never slip back to where it started without them choosing that.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { fileSealKey, mailCodeSender, memoryMailer, SigningService, SqliteStore, type DocInput } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";

async function reader(t: TestContext) {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-kept-"));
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
  const app = createApp({ service, store, docs: memoryDocIndex(), publicUrl: base, businessKey: "local-only-kept-test", demo: false, links: { mailer, from }, now, log: () => {} });
  const browser = await chromium.launch();
  t.after(() => browser.close());

  const doc = (album: number): DocInput => ({
    yesdoc: 1,
    title: "Wedding photography",
    date: "2026-12-01",
    from: { name: "Half Light" },
    to: { name: "Sam Rivera" },
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
    currency: "CAD",
    parts: [
      { kind: "lines", id: "work", items: [
        { id: "day", text: "The day", qty: 1, unitCents: 480000 },
        { id: "album", text: "Album", qty: 1, unitCents: album, kind: "optional", on: false },
        { id: "hours", text: "Extra hours", qty: 1, unitCents: 25000, qtyRange: { min: 1, max: 6 } },
      ] },
      { kind: "choice", id: "place", ask: "Where?", options: [{ id: "park", text: "The park" }, { id: "hall", text: "The hall" }] },
      { kind: "field", id: "when", ask: "Date", type: "date", required: true },
      { kind: "field", id: "notes", ask: "Notes", type: "text" },
      { kind: "acknowledge", id: "ack", text: "I read the weather plan." },
    ],
  });
  const { docId, rev } = await service.create(doc(75000));
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const total = (text: string) => page.locator("#next-total").getByText(text, { exact: true }).waitFor();
  const link = `${base}/d/${docId}`;
  return { browser, page, link, total, service, doc, docId, rev, mailer };
}

test("an agreement revised while open discards old answers and acknowledgements", async (t) => {
  const ready = await reader(t);
  if (!ready) return;
  const { page, link, service, doc, docId, rev, total, mailer } = ready;
  await page.goto(link);
  await page.locator('[name="field.notes"]').fill("An answer for the earlier terms.");
  await page.locator('[name="ack.ack"]').check();
  // Revise while the final preview of the original terms is in flight.
  // Otherwise a delayed acknowledgement can navigate the browser first
  // and Playwright ends up checking the album on the *new* terms.
  let previous: URLSearchParams | undefined;
  await page.route(link, async (route: any) => {
    const fields = new URLSearchParams(route.request().postData() ?? "");
    if (!previous && fields.has("on.album")) {
      previous = fields;
      await service.revise(docId, doc(90000), "Updated album price", undefined, rev);
    }
    await route.continue();
  });
  await page.locator('[name="on.album"]').check();
  await page.locator('form[data-live] [name="rev"][value="2"]').waitFor({ state: "attached" });
  assert.equal(previous?.get("rev"), "1");
  assert.equal(previous?.get("ack.ack"), "1");
  assert.equal(previous?.get("field.notes"), "An answer for the earlier terms.");
  assert.equal(await page.locator('[name="ack.ack"]').isChecked(), false);
  assert.equal(await page.locator('[name="on.album"]').isChecked(), false);
  assert.equal(await page.locator('[name="field.notes"]').inputValue(), "");
  assert.equal(page.url(), link);
  await total("$5,050.00");
  assert.equal((await service.state(docId)).version, undefined);
  assert.equal(mailer.sent.length, 0);
});

test("a refresh follows a signing pause and a withdrawal without submitting anything", async (t) => {
  const ready = await reader(t);
  if (!ready) return;
  const { page, link, service, docId, mailer } = ready;
  await page.goto(link);
  await service.ask(docId, { signerId: "s1", text: "Could the date change?" });
  await page.locator('[name="on.album"]').check();
  await page.locator(".request-wait").waitFor({ state: "attached" });
  assert.equal(await page.getByRole("button", { name: "Continue to sign" }).count(), 0);
  await service.withdrawAsk(docId, 1, "s1");
  await page.locator('[name="on.album"]').click();
  await page.getByRole("button", { name: "Continue to sign" }).waitFor();
  await service.withdraw(docId);
  await page.locator('[name="on.album"]').click();
  await page.getByRole("heading", { name: /withdrew this agreement/i }).waitFor();
  assert.equal(await page.locator("form[data-live]").count(), 0);
  assert.equal(page.url(), link);
  assert.equal((await service.state(docId)).version, undefined);
  assert.equal(mailer.sent.length, 0);
});

test("live recalculation and manual refresh keep typed answers out of every URL", async (t) => {
  const ready = await reader(t);
  if (!ready) return;
  const { browser, link, service, docId, mailer } = ready;
  for (const javaScriptEnabled of [false, true]) {
    const page = await (await browser.newContext({ javaScriptEnabled })).newPage();
    page.setDefaultTimeout(10000);
    const requests: string[] = [];
    page.on("request", (req: { url(): string }) => requests.push(req.url()));
    await page.goto(link);
    await page.locator('[name="field.notes"]').fill("SampleFieldValue");
    await page.locator('[name="on.album"]').check();
    if (!javaScriptEnabled) await page.locator("[data-update]").click();
    await page.locator("#next-total").getByText("$5,800.00", { exact: true }).waitFor();
    assert.equal(await page.locator('[name="field.notes"]').inputValue(), "SampleFieldValue");
    assert.equal(page.url(), link);
    assert.deepEqual(requests.filter(url => /SampleFieldValue|field\.notes|picked=1/.test(url)), []);
    assert.equal((await service.state(docId)).version, undefined);
    assert.equal(mailer.sent.length, 0);
  }
});

test("a reload keeps the client's choices, and a new revision starts clean", async (t) => {
  const ready = await reader(t);
  if (!ready) return;
  const { browser, page, link, total, service, doc, docId, rev, mailer } = ready;
  await page.goto(link);
  await total("$5,050.00");
  await page.locator('[name="on.album"]').check();
  await page.locator('[name="qty.hours"]').fill("3");
  await page.getByLabel("The hall").check();
  await page.locator('[name="field.when"]').fill("2027-06-12");
  await page.locator('[name="field.notes"]').fill("Grandma sits in front.");
  await page.locator('[name="ack.ack"]').check();
  await total("$6,300.00");

  await page.reload();
  await total("$6,300.00");
  assert.equal(await page.getByLabel("The hall").isChecked(), true);
  assert.equal(await page.locator('[name="field.when"]').inputValue(), "2027-06-12");
  assert.equal(await page.locator('[name="field.notes"]').inputValue(), "Grandma sits in front.");
  assert.equal(await page.locator('[name="ack.ack"]').isChecked(), true);
  assert.equal(page.url(), link, "answers stay out of the address");

  // Clearing something is a choice too.
  await page.locator('[name="on.album"]').uncheck();
  await total("$5,550.00");
  await page.reload();
  await total("$5,550.00");

  // Someone else opening the same link starts from the agreement as sent.
  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await other.locator("#next-total").getByText("$5,050.00", { exact: true }).waitFor();

  // What they kept is what they sign.
  await page.getByRole("button", { name: "Continue to sign" }).click();
  await page.getByRole("button", { name: "Send me a code" }).waitFor();
  assert.match(await page.locator("body").innerText(), /\$5,550\.00/);
  assert.match(await page.locator("body").innerText(), /Grandma sits in front\./);

  // A new revision is read afresh: nothing picked on the old terms carries over.
  await service.revise(docId, doc(90000), "The album costs more.", undefined, rev);
  await page.goto(link);
  await total("$5,050.00");
  assert.equal(await page.getByLabel("The hall").isChecked(), false);
  assert.equal(await page.locator('[name="field.notes"]').inputValue(), "");

  // Once this version is signed, only the proposed total can move.
  const { n } = await service.freeze(docId, (await service.state(docId)).rev, {
    choice: { place: "hall" }, field: { when: "2027-06-12", notes: "Use the main entrance." }, ack: { ack: true },
  });
  const { challengeId } = await service.requestCode(docId, n);
  const code = /^\s{4}(\d{6})$/m.exec(mailer.sent.at(-1)!.text)![1]!;
  await service.sign(docId, { challengeId, code, agree: true, typedName: "Sam Rivera", mark: [[[5, 9], [110, 70], [250, 25]]] });
  await service.proposeChange(docId, doc(95000), "Updated album price");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(link);
  await page.locator('[name="on.album"]').check();
  const comparison = page.locator("#change-total dd");
  await page.locator("#change-total").getByText("$6,000.00 CAD", { exact: true }).waitFor();
  assert.deepEqual(await comparison.allTextContents(), ["$5,050.00 CAD", "$6,000.00 CAD"]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.equal(await page.getByRole("button", { name: "Continue to sign" }).count(), 1);
  assert.equal((await service.state(docId)).signed!.n, n);
});
