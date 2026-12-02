// npm run eval:forms [-- <folder>]
//
// Prints how well readForm finds the places to sign on each eval form. With a
// folder, also scores real forms kept outside the repository: each `x.pdf`
// with an `x.places.json` beside it holding the truth as a list of
// { page, kind, x, y, w, h } in PDF points from the bottom left.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { evalForms, type EvalForm } from "./forms.ts";
import { score, totals, type Score } from "./score.ts";
import { signAndCheck } from "./sign.ts";

const pct = (n: number) => `${Math.round(n * 100)}%`;
const at = (one: { page: number; kind: string; x: number; y: number }) => `${one.kind} p${one.page} (${Math.round(one.x)},${Math.round(one.y)})`;

function show(scores: Score[]) {
  for (const one of scores) {
    const mark = one.right === one.expected && !one.extra.length ? "ok  " : one.needsEyes ? "eyes" : "FAIL";
    console.log(`${mark} ${one.name.padEnd(18)} ${String(one.right).padStart(3)}/${String(one.expected).padEnd(3)} right, ${one.extra.length} extra   ${one.about}`);
    for (const miss of one.missed) console.log(`       missed      ${at(miss)}`);
    for (const wrong of one.wrongKind) console.log(`       wrong kind  ${at(wrong.truth)} read as ${wrong.found.kind} ("${wrong.found.label}")`);
    for (const extra of one.extra) console.log(`       extra       ${at(extra)} "${extra.label}"`);
  }
}

const made = await evalForms();
const scores: Score[] = [];
for (const form of made) scores.push(await score(form));
show(scores);
const readable = totals(scores.filter((one) => !one.needsEyes));
console.log(`\nForms with text and lines: found ${pct(readable.recall)} of ${readable.expected} places; ${pct(readable.precision)} of what was found is a real place.`);

console.log("\nSigning each form and checking the PDF that comes out:");
let bad = 0;
for (const form of made.filter((one) => !one.needsEyes)) {
  const signed = await signAndCheck(form);
  bad += signed.problems.length;
  console.log(`${signed.problems.length ? "FAIL" : "ok  "} ${signed.name.padEnd(18)} ${signed.places ? `${signed.places} places signed, words kept, seal intact` : "nothing to sign"}`);
  for (const problem of signed.problems) console.log(`       ${problem}`);
}

const folder = process.argv[2];
if (folder) {
  const real: EvalForm[] = [];
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".pdf")).sort()) {
    const truthAt = join(folder, file.replace(/\.pdf$/, ".places.json"));
    if (!existsSync(truthAt)) {
      console.log(`skip ${file}: no ${file.replace(/\.pdf$/, ".places.json")} beside it`);
      continue;
    }
    real.push({ name: file.replace(/\.pdf$/, ""), about: "real form", bytes: new Uint8Array(readFileSync(join(folder, file))), truth: JSON.parse(readFileSync(truthAt, "utf8")) });
  }
  const realScores: Score[] = [];
  for (const form of real) realScores.push(await score(form));
  console.log(`\nReal forms in ${folder}:`);
  show(realScores);
  const sum = totals(realScores);
  console.log(`\nReal forms: found ${pct(sum.recall)} of ${sum.expected} places; ${pct(sum.precision)} of what was found is a real place.`);
}

if (readable.recall < 1 || readable.precision < 1 || bad) process.exitCode = 1;
