import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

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
  assert.equal(checkDraft("nope")[0]!.at, "(document)");
});

test("a draft that cannot be approved by direct email stays local", async () => {
  const install = fakeInstall(() => [201, {}]);
  const client = createClient({ fetch: install.fetch });
  const self = toSelf(draft(), "owner@example.test");
  const tests: [Draft, string][] = [
    [{ ...draft(), from: { name: "Studio" } }, "from.email"],
    [{ ...draft(), expiresAt: "2000-01-01T00:00:00Z" }, "expiresAt"],
    [{ ...self, cc: [{ email: "copies@example.test" }] }, "cc"],
    [{ ...self, signers: [...self.signers, { id: "s2", name: "Second", email: "OWNER@example.test" }] }, "signers[1].email"],
    [{ ...draft(), parts: [{ kind: "text", id: "terms", text: "Fictional summary" }], form: { pdf: "a".repeat(64), places: [{ kind: "signature", signer: "s1", page: 1, x: 55, y: 55, w: 110, h: 28 }] } }, "form"],
  ];
  for (const [input, at] of tests) {
    assert.ok(checkDraft(input).some(problem => problem.at === at), at);
    assert.equal((await client.send(input)).status, "problems");
  }
  assert.equal(install.asked.length, 0);
});

test("toSelf makes the sender and every signer one address, and tryLink carries the draft", () => {
  const mine = toSelf({ ...draft(), cc: [{ email: "observer@example.com" }] }, "me@example.com");
  assert.ok(!("cc" in mine));
  assert.equal(mine.from.email, "me@example.com");
  assert.deepEqual(mine.signers!.map((s) => s.email), ["me@example.com"]);
  const phoned = toSelf({ ...draft(), signers: [{ id: "s1", name: "Pat", email: "pat@example.com", phone: "+17805550142" }] }, "me@example.com");
  assert.deepEqual(phoned.signers, [{ id: "s1", name: "Pat", email: "me@example.com" }]);
  const noSigners = toSelf({ ...draft(), signers: undefined }, "me@example.com");
  assert.deepEqual(noSigners.signers, [{ id: "s1", name: "Sam Rivera", email: "me@example.com" }]);
  assert.throws(() => tryLink(draft()), /fictional/);
  const link = tryLink(draft(), "https://x.test/", { fictional: true });
  assert.ok(link.startsWith("https://x.test/try?d="));
  assert.equal(JSON.parse(decodeURIComponent(link.split("?d=")[1]!)).yesdoc, 1);
  assert.equal(JSON.parse(decodeURIComponent(link.split("?d=")[1]!)).title, "Kitchen repaint");
});

test("try requires opt-in before putting a draft in a URL", async () => {
  const out: string[] = [], err: string[] = [];
  const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s), stdin: () => JSON.stringify(draft()) };
  assert.notEqual(await main(["try", "-"], io), 0);
  assert.equal(out.length, 0);
  assert.match(err.join(""), /--fictional/);
  assert.doesNotMatch(err.join(""), /Kitchen|sam@/);
  assert.equal(await main(["try", "-", "--fictional"], io), 0);
  assert.match(out[0]!, /try[?]d=/);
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

test("read follows personal, signing and revision links without sending private query or fragment data", async () => {
  const install = fakeInstall((url) => [200, { url }]);
  const client = createClient({ base: "https://x.test", fetch: install.fetch });
  const url = "https://x.test/d/abc/doc.json";
  for (const link of ["/d/abc", "/d/abc?as=signer", "https://x.test/d/abc?choices=test#sign", "https://x.test/d/abc/#private", url + "?q=question#private"]) {
    assert.deepEqual(await client.read(link), { url });
  }
  assert.deepEqual(await client.read(url + "?as=signer&since=1#private"), { url: url + "?since=1" });
  const requests = install.asked.length;
  for (const link of ["", "https://x.test/confirm/abc", "file:///d/abc", "https://x.test/d/abc/notes", "//other.test/d/abc"])
    await assert.rejects(client.read(link), /agreement link/i);
  assert.equal(install.asked.length, requests);
});

test("a lost or malformed reply never reports a successful read or advises a blind resend", async () => {
  let next: [number, unknown] = [200, "An HTML page instead of the agreement"];
  const install = fakeInstall(() => next);
  const client = createClient({ base: "https://x.test", fetch: install.fetch });
  await assert.rejects(client.read("abc"));
  next = [200, { status: "sent" }];
  await assert.rejects(client.status("https://x.test/api/send/abc"));
  next = [200, { status: "awaiting_sender" }];
  await assert.rejects(client.status("https://x.test/api/send/abc"));
  next = [404, { status: "gone", error: "Not available." }];
  assert.equal((await client.status("https://x.test/api/send/abc")).status, "gone");
  for (next of [[201, {}], [202, { status: "awaiting_sender" }], [200, "An HTML page"], [503, { error: "Not available." }]] as [number, unknown][]) {
    const count = install.asked.length;
    await assert.rejects(client.send(draft()), /unconfirmed.*check.*before/i);
    assert.equal(install.asked.length, count + 1);
  }
  const offline = createClient({ fetch: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(offline.send(draft()), /unconfirmed.*check.*before/i);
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
  const install = fakeInstall(() => [201, { status: "sent", page: "https://x.test/d/abc", data: "", sentTo: "me@example.com", mailed: false }]);
  globalThis.fetch = install.fetch;
  try {
    const sent = await run("send", file, "--to-me", "me@example.com", "--base", "https://x.test");
    assert.equal(sent.code, 0);
    assert.match(sent.out, /https:\/\/x\.test\/d\/abc/);
    assert.doesNotMatch(sent.out, /emailed|on its way/);
    assert.equal(install.asked[0]!.body.document.signers[0].email, "me@example.com");
    assert.equal((await run("send", file, "--to-me", "nobody")).code, 2);
  } finally {
    globalThis.fetch = real;
  }

  const skillDir = join(dir, "skills", "yesdoc");
  assert.equal((await run("skill", skillDir)).code, 0);
  assert.match(readFileSync(join(skillDir, "SKILL.md"), "utf8"), /^---\nname: yesdoc/);
  assert.equal((await run("skill", skillDir)).code, 2, "never overwrites a skill already there");
});

test("help and ambiguous sends stop before reading the agreement or contacting any install", async () => {
  const real = globalThis.fetch;
  const install = fakeInstall(() => [201, { status: "sent", page: "https://x.test/d/abc", data: "https://x.test/d/abc/doc.json" }]);
  globalThis.fetch = install.fetch;
  try {
    let reads = 0;
    const out: string[] = [], err: string[] = [];
    const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s), stdin: () => { reads++; return JSON.stringify(draft()); } };
    for (const help of ["--help", "-h"]) {
      assert.equal(await main(["send", "-", help], io), 0);
      assert.match(out.pop()!, /yesdoc send/);
    }
    const me = "owner@example.test", other = "someone@example.test";
    for (const args of [
      ["--dry-run"], ["--to_me", me], ["--to", me], ["--to-me"], ["--to-me="], ["--to-me", "--json"],
      ["--to-me", " "], ["--to-me", me, "--to-me=" + other], ["--to-me", "nobody"],
      ["--fictional"], ["--json", "--extra"], ["another.json"], ["--base"], ["--base", ""],
      ["--base", "--json"], ["--base="], ["--base", "invalid"], ["--base", "https://x.test", "--base=https://y.test"],
    ]) assert.equal(await main(["send", "-", ...args], io), 2, args.join(" "));
    assert.equal(await main(["check", "-", "--to-me", me], io), 2);
    assert.equal(reads, 0);
    assert.equal(install.asked.length, 0);
    assert.doesNotMatch(err.join(""), /owner@|someone@/);

    assert.equal(await main(["--base=https://x.test/subpath/", "send", "-", "--to-me=" + me, "--json"], io), 0);
    assert.equal(JSON.parse(out.pop()!).status, "sent");
    assert.equal(install.asked.length, 1);
    assert.equal(install.asked[0]!.url, "https://x.test/subpath/api/send");
    assert.deepEqual(install.asked[0]!.body.document, { ...toSelf(draft(), me), yesdoc: 1 });
  } finally {
    globalThis.fetch = real;
  }
});

test("downloading another example preserves a draft and fails clearly when the install cannot serve examples", async () => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-example-"));
  const file = join(dir, "current.json");
  const real = globalThis.fetch;
  let reply: [number, unknown] = [200, draft()];
  const install = fakeInstall(() => reply);
  globalThis.fetch = install.fetch;
  try {
    const err: string[] = [];
    const io = { out: () => {}, err: (s: string) => err.push(s), stdin: () => "" };
    assert.equal(await main(["example", "test", file], io), 0);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).title, draft().title);
    writeFileSync(file, "work in progress");
    assert.equal(await main(["example", "test", file], io), 2);
    assert.match(err.at(-1)!, /already/);
    assert.equal(readFileSync(file, "utf8"), "work in progress");
    for (reply of [[503, { error: "Unavailable" }], [200, "HTML page"], [200, {}]] as [number, unknown][]) {
      assert.equal(await main(["examples"], io), 1);
      assert.equal(await main(["example", "test"], io), 1);
    }
  } finally {
    globalThis.fetch = real;
  }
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
