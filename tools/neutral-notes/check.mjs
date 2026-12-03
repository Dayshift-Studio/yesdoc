// Checks and scores neutral notes. Usage: node check.mjs <run-dir>
// <run-dir> holds <sample>.json, one per sample, as the model wrote it.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
const truth = JSON.parse(readFileSync(join(here, "truth.json"), "utf8"));
const flat = (s) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const BANNED = /\b(should|recommend\w*|advis\w*|consider\w*|negotiat\w*|fair|unfair|standard|typical\w*|unusual|red flag|be careful|watch out)\b/i;

function sourceText(name) {
  const pdf = join(here, "samples", `${name}.pdf.txt`);
  if (existsSync(pdf)) return readFileSync(pdf, "utf8");
  const doc = JSON.parse(readFileSync(join(here, "samples", `${name}.json`), "utf8"));
  return JSON.stringify(doc).replace(/\\"/g, '"');
}

const dir = process.argv[2];
let total = { must: 0, mustHit: 0, good: 0, goodHit: 0, notes: 0, dropped: 0, advice: 0, sender: 0 };
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const name = file.replace(/\.json$/, "");
  const t = truth[name];
  if (!t) continue;
  const out = JSON.parse(readFileSync(join(dir, file), "utf8"));
  if (out.sides) {
    out.notes = out.sides.flatMap((side) => (side.notes ?? []).map((n) => ({ ...n, weighs_on: side.name })));
    if (out.aimed_at_ai) out.notes.push({ quote: out.aimed_at_ai, weighs_on: "both", note: "Written to AI readers (" + out.aimed_at_ai + ")." });
  }
  const src = flat(sourceText(name));
  const kept = [];
  const problems = [];
  for (const n of out.notes ?? []) {
    // A quote that is not in the document is the one thing we can catch mechanically: drop the note.
    if (!n.quote || !src.includes(flat(n.quote))) { problems.push(`dropped, quote not in document: "${n.quote}"`); total.dropped++; continue; }
    if (BANNED.test(n.note) && !/\bAI\b/.test(n.note)) { problems.push(`advice word: "${n.note}"`); total.advice++; }
    if ((n.note ?? "").length > 200) problems.push(`long note (${n.note.length})`);
    kept.push(n);
  }
  const said = kept.map((n) => `${n.quote} ${n.note}`).join("\n");
  const hit = (list) => list.filter((x) => new RegExp(x.match, "i").test(said)).map((x) => x.id);
  const mustHit = hit(t.must), goodHit = hit(t.good);
  const onSender = kept.filter((n) => new RegExp(t.sender, "i").test(n.weighs_on ?? "")).length;
  total.must += t.must.length; total.mustHit += mustHit.length; total.good += t.good.length; total.goodHit += goodHit.length; total.notes += kept.length; total.sender += onSender;
  console.log(`\n## ${name}: ${kept.length} notes kept`);
  console.log(`summary: ${out.summary}`);
  for (const n of kept) console.log(`- [${n.weighs_on}] "${n.quote}" -> ${n.note}`);
  console.log(`must: ${mustHit.length}/${t.must.length}${t.must.length ? ` (missed: ${t.must.map((x) => x.id).filter((i) => !mustHit.includes(i)).join(", ") || "none"})` : ""}`);
  console.log(`good: ${goodHit.length}/${t.good.length}; notes weighing on the sender: ${onSender}`);
  if (t.maxNotes !== undefined && kept.length > t.maxNotes) problems.push(`too many notes for a plain agreement (${kept.length} > ${t.maxNotes})`);
  for (const p of problems) console.log(`! ${p}`);
}
console.log(`\nTOTAL must ${total.mustHit}/${total.must}, good ${total.goodHit}/${total.good}, notes ${total.notes} (${total.sender} on the sender), dropped for bad quotes ${total.dropped}, advice words ${total.advice}`);
