import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileSealKey, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";
import { OWNER, memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { sqliteDocIndex } from "../src/docs.ts";
import { sampleForSelf } from "../src/home-examples.ts";

async function business(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "yesdoc-pages-"));
  const store = new SqliteStore(":memory:");
  const docs = sqliteDocIndex(store.db);
  const mailer = memoryMailer();
  const when = "2026-12-03T13:00:00Z";
  const service = new SigningService({ store, sealKey: fileSealKey({ dir: home }), demo: true, now: () => new Date(when) });
  const server = createServer();
  t.after(() => {
    server.close();
    store.close();
    rmSync(home, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const businessKey = "test-pages-private";
  server.on("request", createApp({
    service, store, docs, publicUrl: base, businessKey, accounts: memoryAccounts(),
    demo: false, links: { mailer, from: "team@example.test" },
  }));
  const login = async (body: Record<string, string>) => {
    const res = await fetch(base + "/business/signin", {
      method: "POST", redirect: "manual", headers: { origin: base }, body: new URLSearchParams(body),
    });
    return res.headers.getSetCookie()[0]?.split(";")[0];
  };
  const cookie = (await login({ key: businessKey }))!;
  const get = (path: string, session = cookie) => fetch(base + path, { headers: { cookie: session }, redirect: "manual" });
  const other = async () => {
    const email = "other@example.test";
    await login({ email });
    return (await login({ email, code: mailer.sent[0]!.text.match(/\d{6}/)![0] }))!;
  };
  const add = async (title: string, owner = OWNER) => {
    const { docId } = await service.create({ ...sampleForSelf("fence", "2026-12-01")!, title });
    await docs.add(docId, when, owner);
    return docId;
  };
  return { base, add, get, other, cookie, docs, store, service };
}

const older = (html: string) => /href="([^"]+)"[^>]*>(?:Search older|Older agreements)/.exec(html)?.[1]?.replaceAll("&amp;", "&");

test("an owner can browse every job past 200, even when equally dated jobs arrive between pages", async t => {
  const { add, get, other } = await business(t);
  const ids = [];
  for (let i = 0; i < 202; i++) ids.push(await add("Fence " + i));
  await add("Hidden job", "different-account");
  let next: string | undefined = "/business";
  const seen: string[] = [];
  while (next) {
    const res = await get(next);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.doesNotMatch(html, /Hidden job/);
    assert.match(html, /Needs attention/);
    const entries = [...html.matchAll(/<a class="row" href="\/business\/d\/([\w-]+)/g)].map(m => m[1]!);
    assert.ok(entries.length > 0 && entries.length <= 100);
    seen.push(...entries);
    next = older(html);
    if (next && seen.length === entries.length) {
      await add("Just arrived");
      assert.equal((await get(next, await other())).status, 400);
      assert.equal((await get(next + "e")).status, 400);
    }
    assert.ok(seen.length <= ids.length);
  }
  assert.equal(seen.length, ids.length);
  assert.deepEqual(new Set(seen), new Set(ids));
});

test("search covers the previous 200 jobs and can continue through older jobs with the filter intact", async t => {
  const { add, get } = await business(t);
  const oldest = await add("Hinges & trim at Lake House");
  await add("Hinges & trim at Foreign House", "another-account");
  for (let i = 0; i < 201; i++) await add(i === 3 ? "Hinges & trim at Smith House" : "Other " + i);
  const first = await (await get("/business?show=out&q=Hinges%20%26%20trim")).text();
  assert.match(first, /Smith House/);
  assert.doesNotMatch(first, /Foreign House|Lake House/);
  const next = older(first)!;
  assert.match(next, /show=out&q=Hinges\+%26\+trim&after=/);
  const last = await (await get(next)).text();
  assert.match(last, /Lake House/);
  assert.ok(last.includes("/business/d/" + oldest));
  assert.match(last, /Back to newest/);
  assert.doesNotMatch(last, /Foreign House|Smith House/);
  assert.equal(older(last), undefined);
  const absent = await (await get("/business?q=not-here")).text();
  assert.match(absent, /No agreements match “not-here” on this page/);
  assert.ok(older(absent));
});

async function paidJob(app: Awaited<ReturnType<typeof business>>, title: string, paidOn: string) {
  const id = await app.add(title);
  const { n } = await app.service.freeze(id, 1, { group: { Scope: "plus" }, ack: { "ack-terms": true } });
  const { challengeId, demoCode } = await app.service.requestCode(id, n);
  await app.service.sign(id, { challengeId, code: demoCode!, typedName: "Erin McLeod", agree: true,
    mark: [[[8, 8], [172, 164], [600, 44]]] });
  await app.service.payStep(id, "deposit", { amountCents: 25100, paidOn, method: "cash" });
  return id;
}

test("a monthly export includes an old job’s backdated payment beyond 250 other jobs", async t => {
  const app = await business(t);
  const id = await paidJob(app, "West yard", "2026-11-30");
  for (let i = 0; i < 251; i++) await app.add("Repair " + i);
  const res = await app.get("/business/bookkeeping/activity.csv?month=2026-11");
  assert.equal(res.status, 200);
  const csv = await res.text();
  assert.match(csv, /"2026-11-30".*"West yard".*"251.00"/);
  assert.ok(!csv.includes(id));
  assert.equal(csv.trim().split("\r\n").length, 2);
});

test("an export continuation works only for the account and month that started it", async t => {
  const app = await business(t);
  for (let i = 0; i < 51; i++) await app.add("Repair " + i);
  const path = "/business/bookkeeping/activity.json?month=2026-12";
  const first = await app.get(path);
  assert.equal(first.status, 200);
  assert.match(first.headers.get("cache-control")!, /no-store/);
  const batch = await first.json();
  assert.ok(batch.next && batch.count > 0 && batch.count <= 50);
  assert.deepEqual(batch.rows, []);
  assert.equal((await app.get(path + "&after=" + batch.next, await app.other())).status, 400);
  assert.equal((await app.get(path.replace("12", "11") + "&after=" + batch.next)).status, 400);
  assert.equal((await app.get("/business?after=" + batch.next)).status, 400);
  assert.equal((await app.get(path + "&after=" + batch.next)).status, 200);
  assert.equal((await app.get(path + "&after=")).status, 400);
  assert.equal((await app.get(path.replace("12", "13"))).status, 400);
});

test("a large monthly download in the browser recovers from interruption without a partial CSV", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const app = await business(t);
  const old = await paidJob(app, "West yard", "2026-11-01");
  for (let i = 0; i < 402; i++) await app.add("Repair " + i);
  const recent = await paidJob(app, "North gate", "2026-11-30");
  const direct = await app.get("/business/bookkeeping/activity.csv?month=2026-11");
  assert.equal(direct.status, 413);
  assert.match(await direct.text(), /open Bookkeeping/);

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, acceptDownloads: true });
  page.setDefaultTimeout(8000);
  await page.context().addCookies([{ url: app.base, name: app.cookie.split("=")[0], value: app.cookie.split("=")[1] }]);
  let downloads = 0;
  page.on("download", () => { downloads++; });
  let interrupt = true;
  await page.route("**/*", (route: any) => {
    const url = new URL(route.request().url());
    if (url.origin !== app.base) return route.abort();
    if (interrupt && url.pathname.endsWith("activity.json") && url.searchParams.has("after")) {
      interrupt = false;
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(app.base + "/business");
  await page.getByRole("link", { name: "Older agreements" }).click();
  await page.getByRole("link", { name: "Back to newest" }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.goto(app.base + "/business/bookkeeping");
  await page.getByLabel("Month", { exact: true }).fill("2026-11");
  const button = page.getByRole("button", { name: "Download CSV" });
  await button.click();
  await page.getByText(/No file downloaded/).waitFor();
  assert.equal(downloads, 0);
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  assert.equal(download.suggestedFilename(), "yesdoc-2026-11.csv");
  const csv = readFileSync(await download.path(), "utf8");
  assert.match(csv, /"2026-11-01".*"West yard"[^]*"2026-11-30".*"North gate"/);
  assert.ok(!csv.includes(old) && !csv.includes(recent));
  assert.equal(csv.trim().split("\r\n").length, 3);
  assert.equal(downloads, 1);
});
