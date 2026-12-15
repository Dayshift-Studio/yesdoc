import test from "node:test";
import assert from "node:assert/strict";
import { sitePage } from "../src/site.ts";

test("a signer gets a direct path from the PDF page, away from sender setup", () => {
  const facts = { publicUrl: "https://yesdoc.test", connector: true, demo: false, openSend: true, selfSign: true };
  const page = sitePage(facts, "/pdf");
  assert.match(page, /href="\/business\/upload\?self=1">Sign it myself/);
  assert.match(page, /href="\/business\/upload">/);
  assert.match(page, /original invitation/);
  assert.ok(!sitePage({ ...facts, selfSign: false }, "/pdf").includes("?self=1"));
  assert.ok(!sitePage(facts).includes("enable_schedule"));
});
