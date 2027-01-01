import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const run = (...options: string[]) => spawnSync(process.execPath,
  ["--no-warnings", fileURLToPath(new URL("run.ts", import.meta.url)), "--dry", "--vendors", "openai", "--trials", "1", ...options],
  { encoding: "utf8", env: { PATH: process.env.PATH } });

test("compare the actual release and repo descriptions on identical prompts offline", t => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pick-rate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "SKILL.md");
  writeFileSync(file, "---\r\nname: yesdoc\r\ndescription: A packaged fixture.\r\n---\r\n# Body stays out of the prompt");
  const released = run("--suite", "chatgpt", "--skill", file);
  const repo = run("--suite", "chatgpt");
  for (const check of [released, repo]) {
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, /Dry run\. No provider calls or result writes/);
    assert.equal((check.stdout.match(/ \[pick\] /g) ?? []).length, 6);
    assert.equal((check.stdout.match(/ \[leave\] /g) ?? []).length, 6);
    assert.match(check.stdout, /link \[pick\] https:\/\/yesdoc\.app\/d\/[\w-]{22}\n/);
    assert.doesNotMatch(check.stdout, /Body stays out/);
  }
  assert.match(released.stdout, /- yesdoc: A packaged fixture\./);
  assert.doesNotMatch(repo.stdout, /A packaged fixture/);
  assert.equal(released.stdout.split("\nquote [pick]")[1], repo.stdout.split("\nquote [pick]")[1]);
  assert.notEqual(released.stdout.match(/out\/results-chatgpt-\w+\.jsonl/)![0], repo.stdout.match(/out\/results-chatgpt-\w+\.jsonl/)![0]);
  assert.match(run().stdout, /Suite general\. Results out\/results\.jsonl/);
});

test("reject an ambiguous skill, missing file, bad suite or mistyped option", t => {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pick-rate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "SKILL.md");
  for (const header of ["name: other\ndescription: Test", "name: yesdoc", "name: yesdoc\ndescription: >\n  Test", "name: yesdoc\ndescription: First\ndescription: Second"]) {
    writeFileSync(file, `---\n${header}\n---\ndescription: Outside the front matter`);
    const result = run("--skill", file);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Expected a yesdoc SKILL/);
  }
  assert.notEqual(run("--skill", join(dir, "missing.md")).status, 0);
  assert.notEqual(run("--suite", "missing").status, 0);
  assert.notEqual(run("--dry-run").status, 0);
});
