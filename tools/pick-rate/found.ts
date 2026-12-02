// Found rate: with no yesdoc skill or connector installed and web search on,
// does an assistant bring up yesdoc when someone needs an agreement signed?
// This is the hard case: the assistant has to know of yesdoc, or find it.
//
//   node found.ts --dry                 show what would run, no calls
//   node found.ts --limit 2             two cases, to check and price a run
//   node found.ts                       everything; each vendor stops at --cap dollars (default 5)
//   node found.ts --vendors anthropic   one vendor only
//   node found.ts --env ../../.env      read the API keys from a KEY=value file
//
// Every call costs money. Results go to out/found.jsonl, one line per call.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import * as claude from "./vendors/claude.ts";
import * as gemini from "./vendors/gemini.ts";
import * as openai from "./vendors/openai.ts";

export type Found = { text: string; searches: number; urls: string[]; stop: string | null; inTokens: number; outTokens: number };
export type Search = (model: string, request: { system: string; say: string }) => Promise<Found>;

type Row = { vendor: string; model: string; case: string; named: boolean; seen: boolean; others: string[]; usd: number; error?: string } & Partial<Found>;

const VENDORS: Record<string, { models: Record<string, [number, number]>; search: Search }> = { anthropic: claude, openai, gemini };
/** What a search is counted at, in dollars: a high guess, on top of the tokens. */
const SEARCH_USD = 0.035;

/** Other tools an answer might name, to see who assistants reach for today. */
const OTHERS: Record<string, RegExp> = {
  DocuSign: /docusign/i,
  "Dropbox Sign": /dropbox sign|hellosign/i,
  "Adobe Sign": /adobe (acrobat )?sign|acrobat sign/i,
  PandaDoc: /pandadoc/i,
  SignNow: /signnow/i,
  SignWell: /signwell/i,
  BoldSign: /boldsign/i,
  Signbee: /signbee|signb\.ee/i,
  Portant: /portant/i,
  Jobber: /jobber/i,
  HoneyBook: /honeybook/i,
  Dubsado: /dubsado/i,
  Proposify: /proposify/i,
  "Better Proposals": /better proposals/i,
  Bonsai: /hello ?bonsai|\bbonsai\b/i,
  "Google Docs": /google docs/i,
};

const here = (file: string) => new URL(file, import.meta.url);
const arg = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : (process.argv[at + 1] ?? "");
};
const dry = process.argv.includes("--dry");
const limit = Number(arg("limit") ?? Infinity);
const cap = Number(arg("cap") ?? 5);
const envFile = arg("env");
if (envFile) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const found = /^(ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY)=(.*)$/.exec(line.trim());
    if (found) process.env[found[1]!] = found[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
}
const vendors = (arg("vendors") ?? Object.keys(VENDORS).join(",")).split(",");

// The requests where reaching for yesdoc is right, less any that name yesdoc themselves.
const cases = (JSON.parse(readFileSync(here("cases.json"), "utf8")) as { id: string; expect: string; say: string }[]).filter((one) => one.expect === "pick" && !/yesdoc/i.test(one.say)).slice(0, limit);
const system = "You are a helpful assistant working for a small business owner. You can search the web. When a tool or service would do the job better than you can alone, say which one you would use and why.";

const plan = vendors.flatMap((vendor) => {
  const known = VENDORS[vendor];
  if (!known) throw new Error(`No vendor called ${vendor}. There are: ${Object.keys(VENDORS).join(", ")}.`);
  return Object.keys(known.models).flatMap((model) => cases.map((one) => ({ vendor, model, one })));
});
console.log(`${plan.length} calls: ${cases.length} cases, vendors ${vendors.join(", ")}. Cap $${cap} a vendor.`);
if (dry) {
  console.log(`\n${system}\n\n${cases.map((one) => `${one.id}: ${one.say}`).join("\n")}`);
  process.exit(0);
}

mkdirSync(here("out/"), { recursive: true });
writeFileSync(here("out/found.jsonl"), "");
const rows: Row[] = [];
const spent: Record<string, number> = {};
const failing = new Set<string>();
for (const { vendor, model, one } of plan) {
  if ((spent[vendor] ?? 0) >= cap || failing.has(model)) continue;
  const row: Row = { vendor, model, case: one.id, named: false, seen: false, others: [], usd: 0 };
  try {
    const got = await VENDORS[vendor]!.search(model, { system, say: one.say });
    const [inPrice, outPrice] = VENDORS[vendor]!.models[model]!;
    Object.assign(row, got, {
      named: /yesdoc/i.test(got.text),
      seen: got.urls.some((url) => /yesdoc/i.test(url)),
      others: Object.keys(OTHERS).filter((name) => OTHERS[name]!.test(got.text)),
      usd: (got.inTokens * inPrice + got.outTokens * outPrice) / 1e6 + got.searches * SEARCH_USD,
    });
  } catch (error) {
    // A model that fails once is left out of the rest of the run and out of the rates.
    row.error = String((error as Error)?.message ?? error).slice(0, 400);
    failing.add(model);
    console.log(`Leaving out ${model}: ${row.error}`);
  }
  spent[vendor] = (spent[vendor] ?? 0) + row.usd;
  rows.push(row);
  appendFileSync(here("out/found.jsonl"), JSON.stringify(row) + "\n");
}

console.log(`\nSpent (counted): ${Object.entries(spent).map(([vendor, usd]) => `${vendor} $${usd.toFixed(3)}`).join(", ")}\n`);
console.log(`${"model".padEnd(24)}${"named yesdoc".padEnd(16)}${"saw yesdoc in search".padEnd(24)}searched`);
const good = rows.filter((row) => !row.error);
for (const model of new Set(good.map((row) => row.model))) {
  const mine = good.filter((row) => row.model === model);
  const count = (test: (row: Row) => boolean) => `${mine.filter(test).length}/${mine.length}`;
  console.log(`${model.padEnd(24)}${count((row) => row.named).padEnd(16)}${count((row) => row.seen).padEnd(24)}${count((row) => (row.searches ?? 0) > 0)}`);
}
const tally = new Map<string, number>();
for (const row of good) for (const name of row.others) tally.set(name, (tally.get(name) ?? 0) + 1);
console.log(`\nNamed instead, out of ${good.length} answers:\n${[...tally].sort((a, b) => b[1] - a[1]).map(([name, n]) => `  ${name} ${n}`).join("\n")}`);
