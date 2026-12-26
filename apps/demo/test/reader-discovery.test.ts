import assert from "node:assert/strict";
import test from "node:test";
import { supportPage } from "../src/legal.ts";
import { openIn } from "../src/notes-view.ts";
import { sitePage } from "../src/site.ts";
import { connectPage } from "../src/views.ts";

const publicUrl = "https://yesdoc.test";
const connectorUrl = "https://connect.test";
const href = "/d/abcdefghijklmnopqrstuv";
const options = { email: "erin@example.test", publicUrl, address: connectorUrl + "/mcp", routine: "Every morning, check my YesDoc inbox." };

test("connecting an assistant offers a private review of this agreement before any optional routine", () => {
  for (const connected of [undefined, { name: "ChatGPT", mark: "chatgpt" as const }]) {
    const page = connectPage({ ...options, connections: connected ? [{ ...connected, id: "one" }] : [], back: { href, title: "Sender-provided title" } }).text;
    const copy = /aria-label="Agreement link">[^<]*<\/textarea>\s*<button[^>]+data-copy="([^"]+)"/.exec(page)?.[1];
    assert.equal(copy, publicUrl + href);
    assert.doesNotMatch(copy, /Sender-provided title|erin@|\/notes\/|Every morning/);
    assert.ok(page.indexOf(copy) < page.indexOf(options.routine));
    assert.doesNotMatch(page, /href="https:[^"]*(?:\/d\/|%2Fd%2F)/i);
    assert.match(page, /refresh YesDoc/i);
  }
  const generic = connectPage(options).text;
  assert.doesNotMatch(generic, /as it happens/);
  assert.match(connectPage({ ...options, events: true }).text, /Ask it to alert you when a client gives notice/);
  assert.match(generic, /paste your agreement link/i);
  assert.ok(!generic.includes(publicUrl + "/d/"));
});

test("Open in ChatGPT passes only the agreement link without forwarding private note keys or signing parameters", () => {
  const link = publicUrl + href;
  const target = new URL(openIn(link + "/notes/private-key?as=sam#sign").chatgpt);
  assert.equal(target.origin, "https://chatgpt.com");
  const prompt = target.searchParams.get("q")!;
  assert.equal(prompt, link);
  assert.doesNotMatch(prompt, /private-key|sam|#sign/);
});

test("setup distinguishes the main connection from optional review without account access", () => {
  const facts = { publicUrl, connectorUrl, openSend: true, connector: true, demo: false };
  for (const page of [sitePage(facts, "/developers"), supportPage(facts, {})]) {
    assert.ok(page.includes(connectorUrl + "/mcp</code>"));
    assert.ok(page.includes(connectorUrl + "/mcp/reader</code>"));
    assert.match(page, /without account access/i);
  }
  assert.ok(!supportPage({ ...facts, connector: false }, {}).includes(connectorUrl + "/mcp</code>"));
});
