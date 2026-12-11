// The function is bundled with its PDF and mail libraries in a second file read only when first
// used (later.ts). Bundled the same way, a start must not read that file, and an agreement must
// still be drawn, signed and sealed, a form read, and a mailer made.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { build } from "esbuild";

import { buildLater, loadLater } from "../later.ts";

test("a bundled start leaves the PDF and mail libraries unread until a PDF is drawn", { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-bundle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await buildLater(join(dir, "later.js"));
  await build({
    entryPoints: [new URL("bundle-entry.ts", import.meta.url).pathname],
    plugins: [loadLater],
    external: ["./later.js"],
    outfile: join(dir, "index.js"),
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    define: { "import.meta.url": "undefined", "import.meta.resolve": "undefined" },
    logLevel: "error",
  });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "commonjs" }));
  const script = `
    const Module = require("node:module");
    const load = Module._load;
    let read = 0;
    Module._load = function (request, ...rest) { if (request === "./later.js") read++; return load.call(this, request, ...rest); };
    const { run } = require(${JSON.stringify(join(dir, "index.js"))});
    const atStart = read;
    run(${JSON.stringify(join(dir, "seal"))}, "a-store-key-of-24-characters-or-more").then((done) => console.log(JSON.stringify({ atStart, ...done })), (error) => { console.error(error); process.exit(1); });`;
  const said = JSON.parse(execFileSync(process.execPath, ["--no-warnings", "-e", script], { encoding: "utf8" }).trim().split("\n").pop()!);
  assert.equal(said.atStart, 0, "later.js was read while the function started");
  assert.ok(said.version > 1000);
  assert.equal(said.sealed, "intact");
  assert.ok(said.places > 0);
  assert.equal(said.mailer, "function");
});
