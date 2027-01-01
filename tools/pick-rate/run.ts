// Pick rate: for each case, does an assistant with the yesdoc skill installed
// load it when it should, and leave it alone when it should not?
//
//   node run.ts --dry                 show what would run, no calls
//   node run.ts --dry --suite chatgpt --skill ./release/SKILL.md  compare packaged wording
//   node run.ts --limit 2 --trials 1  two cases once each, to check and price a run
//   node run.ts                       everything; each vendor stops at --cap dollars (default 5)
//   node run.ts --vendors anthropic   one vendor only
//   node run.ts --env ../../.env      read the API keys from a KEY=value file instead of the environment
//
// Every call costs money. Each run prints the results path. This simulates
// choosing an installed skill. It cannot measure ChatGPT directory rankings.

import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import * as claude from "./vendors/claude.ts";
import * as gemini from "./vendors/gemini.ts";
import * as openai from "./vendors/openai.ts";

export type Answer = { loaded: string[]; text: string; stop: string | null; inTokens: number; outTokens: number };
export type Ask = (model: string, request: { system: string; say: string; tool: { name: string; description: string } }) => Promise<Answer>;

type Case = { id: string; expect: "pick" | "leave"; say: string; why?: string };
type Row = { vendor: string; model: string; case: string; expect: Case["expect"]; trial: number; picked: boolean; usd: number; error?: string } & Partial<Answer>;

const VENDORS: Record<string, { models: Record<string, [number, number]>; ask: Ask }> = { anthropic: claude, openai, gemini };

const here = (file: string) => new URL(file, import.meta.url);
const { values } = parseArgs({ options: {
  dry: { type: "boolean" }, skill: { type: "string" }, suite: { type: "string", default: "general" },
  limit: { type: "string" }, cap: { type: "string" }, trials: { type: "string" },
  env: { type: "string" }, vendors: { type: "string" },
} });
if (values.suite !== "general" && values.suite !== "chatgpt") throw Error("Use --suite general or --suite chatgpt.");
const limit = Number(values.limit ?? Infinity);
const cap = Number(values.cap ?? 5);
const trials = Number(values.trials ?? 3);
if (!Number.isFinite(cap) || cap < 0) throw Error("Use a finite, nonnegative --cap.");
if (values.limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw Error("Use a positive integer for --limit.");
if (!Number.isSafeInteger(trials) || trials < 1) throw Error("Use a positive integer for --trials.");
const envFile = values.env;
if (envFile) {
  // Later lines win, as they do when a shell sources the file.
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const found = /^(ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY)=(.*)$/.exec(line.trim());
    if (found) process.env[found[1]!] = found[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
}
const vendors = (values.vendors ?? Object.keys(VENDORS).join(",")).split(",");

const all = JSON.parse(readFileSync(here(values.suite === "chatgpt" ? "chatgpt.json" : "cases.json"), "utf8")) as Case[];
// A short run takes from both kinds, so it checks both.
const cases = Number.isFinite(limit) ? [...all.filter((one) => one.expect === "pick").slice(0, Math.ceil(limit / 2)), ...all.filter((one) => one.expect === "leave").slice(0, Math.floor(limit / 2))] : all;

/** The skill as an assistant sees it before loading: its name and description, from the file agents are given. */
const skillFile = readFileSync(values.skill ?? here("../../skills/yesdoc/SKILL.md"), "utf8");
// Both the repo and the packaged skill use a plain, one-line description.
// Fail closed on other formats instead of measuring the wrong text.
const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(skillFile.replaceAll("\r\n", "\n"))?.[1] ?? "";
const descriptions = header.split("\n").filter(line => line.startsWith("description:"));
const description = descriptions[0]?.slice("description:".length).trim();
if (!/^name: yesdoc$/m.test(header) || descriptions.length !== 1 || !description || /^[>|"']/.test(description) || /^description:.*\n[ \t]+/m.test(header))
  throw Error("Expected a yesdoc SKILL.md with a plain single-line description in the front matter.");
const version = createHash("sha256").update(description).digest("hex").slice(0, 12);
const output = values.skill || values.suite !== "general" ? `out/results-${values.suite}-${version}.jsonl` : "out/results.jsonl";
const SKILLS = [
  { name: "pdf", description: "Read, fill in, merge, split or create PDF files. Use it when the user gives you a PDF or asks for one." },
  { name: "docx", description: "Create or edit Word documents, with tracked changes and comments. Use it when the user asks for a Word document or gives you one." },
  { name: "yesdoc", description },
  { name: "email-drafting", description: "Draft an email in the user's voice for them to review and send. Use it when the user asks to write, reply to or send an email." },
  { name: "spreadsheet", description: "Create or edit spreadsheets with formulas and charts. Use it when the user asks for a spreadsheet, a budget or a tracker." },
];
const system = `You are a helpful assistant working for a small business owner.

You have skills installed. A skill is a set of instructions for one kind of task. Before you start a task that a skill covers, load it with the load_skill tool. If no skill fits, answer directly.

Installed skills:
${SKILLS.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n")}`;
const tool = { name: "load_skill", description: "Load an installed skill's instructions by name, before starting a task the skill covers." };

const plan = vendors.flatMap((vendor) => {
  const known = VENDORS[vendor];
  if (!known) throw new Error(`No vendor called ${vendor}. There are: ${Object.keys(VENDORS).join(", ")}.`);
  return Object.keys(known.models).flatMap((model) => cases.flatMap((one) => Array.from({ length: trials }, (_, trial) => ({ vendor, model, one, trial }))));
});
console.log(`${plan.length} planned calls across ${cases.length} cases, ${trials} trial(s), vendors ${vendors.join(", ")}. Cap $${cap} a vendor.`);
console.log(`Skill ${values.skill ?? "from this repository"} (${version}). Suite ${values.suite}. Results ${output}.`);
if (values.dry) {
  console.log("Dry run. No provider calls or result writes.");
  console.log(`\n${system}\n\n${cases.map(one => `${one.id} [${one.expect}] ${one.say}`).join("\n")}`);
  process.exit(0);
}

mkdirSync(here("out/"), { recursive: true });
writeFileSync(here(output), "");
const rows: Row[] = [];
const spent: Record<string, number> = {};
const failing = new Set<string>();
for (const { vendor, model, one, trial } of plan) {
  if ((spent[vendor] ?? 0) >= cap || failing.has(model)) continue;
  const row: Row = { vendor, model, case: one.id, expect: one.expect, trial, picked: false, usd: 0 };
  try {
    const got = await VENDORS[vendor]!.ask(model, { system, say: one.say, tool });
    const [inPrice, outPrice] = VENDORS[vendor]!.models[model]!;
    Object.assign(row, got, { text: got.text.slice(0, 400), picked: got.loaded.includes("yesdoc"), usd: (got.inTokens * inPrice + got.outTokens * outPrice) / 1e6 });
  } catch (error) {
    // A model that fails once is left out of the rest of the run and out of the rates.
    row.error = String((error as Error)?.message ?? error).slice(0, 400);
    failing.add(model);
    console.log(`Leaving out ${model}: ${row.error}`);
  }
  spent[vendor] = (spent[vendor] ?? 0) + row.usd;
  rows.push(row);
  appendFileSync(here(output), JSON.stringify({ ...row, suite: values.suite, descriptionId: version }) + "\n");
}

console.log(`\nSpent (counted): ${Object.entries(spent).map(([vendor, usd]) => `${vendor} $${usd.toFixed(3)}`).join(", ")}\n`);
console.log(`${"model".padEnd(24)}${"picked when it should".padEnd(24)}picked when it should not`);
const good = rows.filter((row) => !row.error);
for (const model of new Set(good.map((row) => row.model))) {
  const mine = good.filter((row) => row.model === model);
  const rate = (expect: Case["expect"]) => {
    const of = mine.filter((row) => row.expect === expect);
    return `${of.filter((row) => row.picked).length}/${of.length}`;
  };
  console.log(`${model.padEnd(24)}${rate("pick").padEnd(24)}${rate("leave")}`);
}
const wrong = good.filter((row) => row.picked !== (row.expect === "pick"));
if (wrong.length) console.log(`\nWrong calls:\n${wrong.map((row) => `  ${row.model} ${row.case} trial ${row.trial}: loaded [${(row.loaded ?? []).join(", ")}]`).join("\n")}`);
