// The weekly email: off until its sender turns it on, Mondays only, once each, and nothing in a quiet week.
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
import { memoryDocIndex } from "../src/docs.ts";
import { nextMonday } from "../src/weekly.ts";

const dir = mkdtempSync(join(tmpdir(), "yesdoc-weekly-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir });
const input = (title: string, name: string, more: Partial<DocInput> = {}): DocInput => ({
  yesdoc: 1, title, date: "2026-12-01", currency: "CAD", from: { name: "Half Light" }, to: { name },
  signers: [{ id: "s1", name, email: `${name.split(" ")[0]!.toLowerCase()}@client.example` }],
  parts: [
    { kind: "lines", id: "work", items: [{ id: "a", text: "Work", qty: 1, unitCents: 100000 }] },
    { kind: "schedule", id: "pay", steps: [{ id: "dep", text: "Deposit", cents: 40000, due: { date: "2026-12-04" } }, { id: "rest", text: "Balance", rest: true, due: { date: "2026-12-10" } }] },
  ], ...more,
});

async function start(t: { after(fn: () => unknown): void }) {
  const store = new SqliteStore(":memory:"), mailer = memoryMailer(), from = "YesDoc <sign@example.com>";
  let at = new Date("2026-12-01T18:00:00Z"); // A Tuesday.
  const now = () => at;
  const service = new SigningService({ store, sealKey, sender: mailCodeSender(mailer, { from }), now });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, docs = memoryDocIndex();
  const app = createApp({ service, store, docs, accounts: memoryAccounts(), businessKey: "a-long-business-key", publicUrl: base, demo: false, links: { mailer, from }, now, log: () => {} });
  const post = (path: string, fields: Record<string, string>, cookie = "") => fetch(base + path, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  const signIn = async (email: string) => {
    await post("/business/signin", { email });
    const path = new URL(/https?:\/\/\S+\/business\/signin\/[\w-]{22}/.exec(mailer.sent.at(-1)!.text)![0]).pathname;
    return (await post(path, {})).headers.getSetCookie()[0]!.split(";")[0]!;
  };
  const send = async (doc: DocInput, cookie: string) => /\/business\/d\/([\w-]{22})/.exec((await post("/business/new", { json: JSON.stringify(doc), send: "1" }, cookie)).headers.get("location")!)![1]!;
  const sign = async (id: string) => {
    const { n } = await service.freeze(id, 1);
    const { challengeId } = await service.requestCode(id, n, "s1");
    const code = /\b\d{6}\b/.exec(mailer.sent.at(-1)!.text)![0];
    await service.sign(id, { challengeId, code, typedName: (await service.doc(id)).doc.signers[0]!.name, mark: [[[10, 10], [200, 120], [400, 40]]], agree: true });
  };
  const weekly = () => mailer.sent.filter((one) => one.subject.startsWith("Your week"));
  /** The daily run, twice over, on each day of a stretch in December. */
  const days = async (first: number, last: number) => {
    for (let n = first; n <= last; n++) { at = new Date(Date.UTC(2026, 11, n, 15, 20)); await Promise.all([run(), run()]); at = new Date(Date.UTC(2026, 11, n, 17, 20)); await run(); }
  };
  const run = () => fetch(base + "/scheduled/reminders");
  const account = async (cookie: string) => (await (await fetch(base + "/business/account", { headers: { cookie } })).text()).replace(/\s+/g, " ");
  return { post, signIn, send, sign, weekly, days, account, service, docs };
}

test("the next one is always a later Monday", () => {
  assert.equal(nextMonday(new Date("2026-12-01T18:00:00Z")), "2026-12-07T15:00:00.000Z");
  assert.equal(nextMonday(new Date("2026-12-06T23:00:00Z")), "2026-12-07T15:00:00.000Z");
  assert.equal(nextMonday(new Date("2026-12-07T09:00:00Z")), "2026-12-14T15:00:00.000Z");
});

test("the weekly email says what needs the sender, what is late or due, and who still has to sign", async (t) => {
  const k = await start(t), dana = await k.signIn("dana@studio.example"), other = await k.signIn("other@studio.example");
  await k.sign(await k.send(input("Fence repair", "Priya Shah"), dana));
  await k.send(input("Deck repair", "Sam Okafor"), dana);
  const asked = await k.send(input("Shed roof", "Lina Duarte"), dana);
  await k.service.ask(asked, { text: "Could it be cedar?", signerId: "s1" });
  const no = await k.send(input("Gate", "Theo Park"), dana);
  await k.service.ask(no, { text: "", signerId: "s1", declines: true });
  await k.send(input("Someone else’s job", "Ann Lee"), other);
  await k.days(2, 7);
  assert.equal(k.weekly().length, 0, "nobody asked for it");

  assert.match(await k.account(dana), /Weekly email.*Turn on/);
  assert.equal((await k.post("/business/account/weekly", { on: "1" }, dana)).status, 303);
  assert.match(await k.account(dana), /The next one is Dec 14, 2026\./);
  await k.days(8, 14);
  assert.equal(k.weekly().length, 1);
  const [mail] = k.weekly();
  assert.equal(mail!.to, "dana@studio.example");
  assert.equal(mail!.subject, "Your week: 2 things need you and 2 overdue");
  assert.match(mail!.text, /Lina Duarte asked for a change to “Shed roof”/);
  assert.match(mail!.text, /Theo Park declined “Gate”/);
  assert.match(mail!.text, /Overdue:\n- .*Deposit, \$400\.00, Priya Shah, “Fence repair”/);
  assert.match(mail!.text, /Waiting for a signature:\n- Sam Okafor: “Deck repair”/);
  assert.match(mail!.text, /Stop this weekly email \(http.*\/business\/account#weekly\)/);
  assert.doesNotMatch(mail!.text, /Lina Duarte: /, "Lina is waiting on Dana");
  assert.doesNotMatch(mail!.text, /Someone else|Ann Lee/);

  await k.days(15, 21);
  assert.equal(k.weekly().length, 2, "one a week");
  await k.post("/business/account/weekly", { on: "0" }, dana);
  await k.days(22, 28);
  assert.equal(k.weekly().length, 2);
});

test("a quiet week sends nothing, and an old unsigned agreement stops being news", async (t) => {
  const k = await start(t), dana = await k.signIn("dana@studio.example");
  await k.post("/business/account/weekly", { on: "1" }, dana);
  await k.days(2, 14);
  assert.equal(k.weekly().length, 0);
  await k.send(input("Deck repair", "Sam Okafor", { parts: [{ kind: "text", id: "t", text: "Repair the deck." }] }), dana);
  await k.days(15, 60);
  assert.deepEqual(k.weekly().map((one) => one.subject), Array(4).fill("Your week: 1 waiting for a signature"));
  assert.equal((await k.post("/business/account/weekly", { on: "1" })).status, 403, "signed out");
});
