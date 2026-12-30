import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { main } from "../src/cli.ts";
import { checkDraft, createClient, toSelf, tryLink, type Draft } from "../src/index.ts";

const draft = (): Draft => ({
  title: "Kitchen repaint",
  from: { name: "Ada Painting", email: "ada@example.com" },
  to: { name: "Sam Rivera" },
  date: "2026-12-06",
  currency: "CAD",
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  parts: [{ kind: "lines", id: "work", items: [{ id: "paint", text: "Paint the kitchen", qty: 1, unitCents: 90000 }] }],
});

/** A fetch that answers like the install, and remembers what it was asked. */
function fakeInstall(answer: (url: string, body: any) => [number, unknown]) {
  const asked: { url: string; body: any }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    asked.push({ url, body });
    const [status, json] = answer(url, body);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

test("checkDraft passes a good draft with no id and says what to fix in a bad one", () => {
  assert.deepEqual(checkDraft(draft()), []);
  const bad = checkDraft({ ...draft(), parts: [{ kind: "lines", id: "work", items: [{ id: "x", text: "X", qty: 1, unitCents: "95" }] }] });
  assert.ok(bad.some((p) => p.at === "parts[0].items[0].unitCents"));
  const sameAddress = checkDraft({ ...draft(), signers: [...draft().signers, { id: "jo", name: "Jo", email: "Sam@example.com" }] });
  assert.ok(sameAddress.some(p => p.at === "signers[1].email"));
  assert.equal(checkDraft("nope")[0]!.at, "(document)");
});

test("toSelf removes additional delivery routes and never transfers another signer's PDF spots", () => {
  const original: Draft = { ...draft(), cc: [{ email: "finance@example.com" }], signers: [
    { id: "s1", name: "Sam", email: "sam@example.com", phone: "+15875550123", order: 1 },
    { id: "s2", name: "Jo", email: "jo@example.com", order: 2 },
  ] };
  const before = structuredClone(original);
  const mine = toSelf(original, "me@example.com");
  assert.deepEqual(mine.signers, [{ id: "s1", name: "Sam", email: "me@example.com" }]);
  assert.equal(mine.cc, undefined);
  assert.deepEqual(original, before);
  assert.deepEqual(checkDraft(mine), []);
  original.form = { pdf: "f".repeat(64), places: original.signers.map(({ id }, i) =>
    ({ kind: "signature", signer: id, page: 1, x: 50, y: 50 + i * 50, w: 100, h: 20 })) };
  assert.ok(checkDraft(toSelf(original, "me@example.com")).some(problem => problem.at === "form.places[1].signer"));
});

test("toSelf makes the sender and signer one address, and tryLink carries the draft", () => {
  const mine = toSelf(draft(), "me@example.com");
  assert.equal(mine.from.email, "me@example.com");
  assert.deepEqual(mine.signers!.map((s) => s.email), ["me@example.com"]);
  const noSigners = toSelf({ ...draft(), signers: undefined }, "me@example.com");
  assert.deepEqual(noSigners.signers, [{ id: "s1", name: "Sam Rivera", email: "me@example.com" }]);
  const link = tryLink(draft(), "https://x.test/");
  assert.ok(link.startsWith("https://x.test/try?d="));
  assert.equal(JSON.parse(decodeURIComponent(link.split("?d=")[1]!)).yesdoc, 1);
  assert.equal(JSON.parse(decodeURIComponent(link.split("?d=")[1]!)).title, "Kitchen repaint");
});

test("send posts the draft and reads every answer the install gives", async () => {
  const sent = { status: "sent", page: "https://x.test/d/abc", data: "https://x.test/d/abc/doc.json", sentTo: "me@example.com" };
  let next: [number, unknown] = [201, sent];
  const install = fakeInstall(() => next);
  const client = createClient({ base: "https://x.test", fetch: install.fetch });

  assert.deepEqual(await client.send(draft()), sent);
  assert.equal(install.asked[0]!.url, "https://x.test/api/send");
  assert.equal(install.asked[0]!.body.document.title, "Kitchen repaint");
  assert.equal(install.asked[0]!.body.document.yesdoc, 1);

  next = [202, { status: "awaiting_sender", confirmSentTo: "a•••@example.com", statusUrl: "https://x.test/api/send/t", expiresAt: "2026-12-08" }];
  assert.equal((await client.send(draft())).status, "awaiting_sender");

  next = [400, { problems: [{ at: "from.email", problem: "Set it." }] }];
  assert.deepEqual(await client.send(draft()), { status: "problems", problems: [{ at: "from.email", problem: "Set it." }] });

  next = [429, { error: "Too many sends in the last hour." }];
  assert.deepEqual(await client.send(draft()), { status: "refused", httpStatus: 429, error: "Too many sends in the last hour." });
  next = [503, { error: "Status temporarily unavailable" }];
  await assert.rejects(client.status("https://x.test/api/send/t"), /Status temporarily unavailable/);

  const before = install.asked.length;
  const refused = await client.send({ ...draft(), currency: "dollars" });
  assert.equal(refused.status, "problems");
  assert.equal(install.asked.length, before, "a draft with problems is never posted");
});

test("read takes a link or an id", async () => {
  const install = fakeInstall((url) => [200, { url }]);
  const client = createClient({ base: "https://x.test", fetch: install.fetch });
  assert.deepEqual(await client.read("abc"), { url: "https://x.test/d/abc/doc.json" });
  assert.deepEqual(await client.read("https://y.test/d/abc/"), { url: "https://y.test/d/abc/doc.json" });
  assert.deepEqual(await client.read("https://y.test/d/abc/doc.json"), { url: "https://y.test/d/abc/doc.json" });
});

test("the command checks, sends to you, and explains what went wrong", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-"));
  const file = join(dir, "doc.json");
  writeFileSync(file, JSON.stringify(draft()));
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s), stdin: () => JSON.stringify(draft()) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };

  assert.deepEqual(await run("check", file), { code: 0, out: "Ready to send.", err: "" });
  assert.equal((await run("check", "-")).code, 0);
  writeFileSync(join(dir, "bad.json"), "{ nope");
  assert.equal((await run("check", join(dir, "bad.json"))).code, 2);
  assert.match((await run("frobnicate")).err, /no "frobnicate" command/);

  const real = globalThis.fetch;
  const install = fakeInstall(() => [201, { status: "sent", page: "https://x.test/d/abc", data: "https://x.test/d/abc/doc.json", sentTo: "me@example.com", mailed: false }]);
  globalThis.fetch = install.fetch;
  try {
    for (const help of ["--help", "-h"]) {
      const result = await run("send", file, help);
      assert.equal(result.code, 0);
      assert.match(result.out, /yesdoc check/);
    }
    for (const args of [
      ["--to-m", "me@example.com"], ["--to-me"], ["--base"], ["--to-me", "--base", "https://x.test"],
      ["--base="], ["--to-me", "one@example.com", "--to-me", "two@example.com"],
      ["--base", "https://x.test", "--base", "https://y.test"], ["unexpected.json"],
    ]) {
      assert.equal((await run("send", file, ...args)).code, 2, args.join(" "));
    }
    assert.equal((await run("example", "renovation-quote", file)).code, 2);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), draft());
    assert.equal(install.asked.length, 0);
    const sent = await run("send", file, "--to-me", "me@example.com", "--base", "https://x.test");
    assert.equal(sent.code, 0);
    assert.match(sent.out, /https:\/\/x\.test\/d\/abc/);
    assert.doesNotMatch(sent.out, /emailed|on its way/);
    assert.equal(install.asked[0]!.body.document.signers[0].email, "me@example.com");
    assert.equal((await run("send", file, "--to-me", "nobody")).code, 2);
    assert.equal((await run("send", "-", "--to-me=me@example.com", "--base=https://x.test")).code, 0);
    assert.equal(install.asked[1]!.body.document.signers[0].email, "me@example.com");
    assert.equal(install.asked[1]!.url, "https://x.test/api/send");
    assert.equal(install.asked.length, 2);
  } finally {
    globalThis.fetch = real;
  }

  const skillDir = join(dir, "skills", "yesdoc");
  assert.equal((await run("skill", skillDir)).code, 0);
  assert.match(readFileSync(join(skillDir, "SKILL.md"), "utf8"), /^---\nname: yesdoc/);
  assert.equal((await run("skill", skillDir)).code, 2, "never overwrites a skill already there");
});

test("the published build runs on its own", () => {
  const here = new URL("..", import.meta.url).pathname;
  execFileSync("node", [join(here, "build.mjs")], { stdio: "pipe" });
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-"));
  const file = join(dir, "doc.json");
  writeFileSync(file, JSON.stringify(draft()));
  assert.equal(execFileSync("node", [join(here, "dist/cli.js"), "check", file], { encoding: "utf8" }).trim(), "Ready to send.");
  assert.match(readFileSync(join(here, "dist/types/yesdoc/src/index.d.ts"), "utf8"), /export declare function checkDraft/);
  assert.doesNotMatch(readFileSync(join(here, "dist/index.js"), "utf8"), /from "\.\.?\//, "the library is one file");
});

test("invitation hints, private query values and anchors stay out of SDK data requests", async () => {
  const install = fakeInstall(url => [200, { url }]);
  const client = createClient({ base: "https://x.test", fetch: install.fetch });
  for (const link of ["/d/abc?as=s1#sign", "https://x.test/d/abc/?c=example", "https://x.test/d/abc/doc.json#details", "abc#sign"])
    assert.deepEqual(await client.read(link), { url: "https://x.test/d/abc/doc.json" });
});

test("invalid responses and lost send acknowledgments cannot report success or retry the send", async () => {
  const sent = { status: "sent", page: "https://x.test/d/abc", data: "https://x.test/d/abc/doc.json" };
  for (const [status, body] of [
    [201, null], [201, {}], [201, { status: "sent" }], [201, { ...sent, data: "" }], [201, { ...sent, mailed: "yes" }],
    [201, { ...sent, statusUrl: false }], [202, { status: "awaiting_sender" }], [502, {}],
  ] as const) {
    const install = fakeInstall(() => [status, body]);
    await assert.rejects(createClient({ fetch: install.fetch }).send(draft()), /Check your agreements/);
    assert.equal(install.asked.length, 1);
  }
  const client = createClient({ fetch: async () => new Response("<html>Login</html>") });
  await assert.rejects(client.read("abc"), /invalid JSON/);
  await assert.rejects(client.send(draft()), /Check your agreements/);
  const malformed = createClient({ fetch: fakeInstall(() => [200, { status: "sent" }]).fetch });
  await assert.rejects(malformed.status("https://x.test/api/send/t"), /status/);
  await assert.rejects(malformed.examples(), /examples/);
  await assert.rejects(malformed.example("test"), /example/);
  const offline = createClient({ fetch: async () => { throw new Error("Offline"); } });
  await assert.rejects(offline.send(draft()), /Check your agreements/);
  assert.throws(() => createClient({ timeoutMs: 0 }), /timeoutMs/);
});

test("a timed-out send aborts the outstanding request and never retries automatically", async () => {
  const requests: AbortSignal[] = [];
  const slow = createClient({ timeoutMs: 10, fetch: async (_, init) => {
    if (init?.signal) requests.push(init.signal);
    await delay(1000, undefined, { signal: init?.signal ?? undefined });
    return new Response("{}", { status: 400 });
  } });
  await assert.rejects(slow.send(draft()), /Check your agreements/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.aborted, true);
  assert.equal(requests[0]!.reason.name, "TimeoutError");
});
