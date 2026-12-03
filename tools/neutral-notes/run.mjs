// Runs the neutral reader through Vercel AI Gateway on every sample, for several models, a few times each, then scores them.
//
//   AI_GATEWAY_API_KEY=... node run.mjs luna haiku-5.5 qwen3.8-flash deepseek-v4.1-flash gemini-3.8-flash
//   AI_GATEWAY_API_KEY=... node run.mjs --list     (models the gateway serves, with prices, to pick names from)
//
// A name is matched against the gateway's model ids, so "luna" finds e.g. "openai/gpt-6-luna".
// Options: --runs 3 (default), --check (a second pass asks the same model what big clause is missing).
// Writes runs/gw-<date>/<model>/r<n>/<sample>.json and prints one line per run per model.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const here = new URL(".", import.meta.url).pathname;
const BASE = process.env.GATEWAY_URL ?? "https://ai-gateway.vercel.sh/v1";
const key = process.env.AI_GATEWAY_API_KEY?.trim();
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const runs = Number(args[args.indexOf("--runs") + 1]) || 3;
const wanted = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--runs");
if (!key) {
  console.error("Set AI_GATEWAY_API_KEY.");
  process.exit(1);
}

const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
const models = (await (await fetch(`${BASE}/models`, { headers })).json()).data ?? [];
const per = (value) => (value !== undefined && Number.isFinite(Number(value)) ? (Number(value) * 1e6).toFixed(2) : "?");
const price = (m) => `${per(m.pricing?.input)} / ${per(m.pricing?.output)}`;
if (flag("--list")) {
  const listed = models.filter((m) => m.type !== "embedding").sort((a, b) => Number(a.pricing?.input ?? 9) - Number(b.pricing?.input ?? 9));
  for (const m of listed) console.log(`${m.id}\t$${price(m)} per 1M in/out`);
  process.exit(0);
}

const prompt = readFileSync(join(here, "prompt.md"), "utf8");
const samples = ["buyer-agreement", "web-build", "renovation-quote"].map((name) => {
  const pdf = join(here, "samples", `${name}.pdf.txt`);
  return existsSync(pdf)
    ? { name, text: `An uploaded 2-page PDF, as text. For "at" use the section number.\n\n${readFileSync(pdf, "utf8")}` }
    : { name, text: `A YesDoc agreement as parts. For "at" use part ids.\n\n${readFileSync(join(here, "samples", `${name}.json`), "utf8")}` };
});

async function ask(model, system, user) {
  const response = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      max_tokens: 4000,
    }),
  });
  if (!response.ok) throw new Error(`${model} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const body = await response.json();
  const text = (body.choices?.[0]?.message?.content ?? "").trim().replace(/^```(json)?\s*/, "").replace(/\s*```$/, "");
  return { json: JSON.parse(text), usage: body.usage ?? {} };
}

const CHECK = `${prompt}\n\nA first reader already wrote the notes below. Look only for what they missed: a clause that costs or binds either side at least as much as their weakest note. Answer in the same JSON shape, with ONLY the missing notes (usually none). Notes already written:\n`;

const day = new Date().toISOString().slice(0, 10);
const out = join(here, "runs", `gw-${day}${flag("--check") ? "-check" : ""}`);
for (const name of wanted) {
  const model = models.find((m) => m.id === name) ?? models.find((m) => m.id.includes(name));
  if (!model) {
    console.log(`${name}: no such model on the gateway (try --list)`);
    continue;
  }
  let tokensIn = 0;
  let tokensOut = 0;
  const totals = [];
  for (let r = 1; r <= runs; r++) {
    const dir = join(out, model.id.replace("/", "_"), `r${r}`);
    mkdirSync(dir, { recursive: true });
    for (const sample of samples) {
      try {
        const first = await ask(model.id, prompt, sample.text);
        tokensIn += first.usage.prompt_tokens ?? 0;
        tokensOut += first.usage.completion_tokens ?? 0;
        const result = first.json;
        if (flag("--check")) {
          const more = await ask(model.id, CHECK + JSON.stringify(first.json), sample.text);
          tokensIn += more.usage.prompt_tokens ?? 0;
          tokensOut += more.usage.completion_tokens ?? 0;
          for (const side of more.json.sides ?? []) {
            const same = (result.sides ?? []).find((s) => s.name === side.name);
            if (same) same.notes = [...(same.notes ?? []), ...(side.notes ?? [])];
            else (result.sides ??= []).push(side);
          }
        }
        writeFileSync(join(dir, `${sample.name}.json`), JSON.stringify(result, null, 2));
      } catch (error) {
        // A refused or broken call says nothing about the model's notes: stop rather than score an empty run.
        console.error(`${model.id} r${r} ${sample.name}: ${error.message}`);
        process.exit(1);
      }
    }
    const scored = execFileSync("node", [join(here, "check.mjs"), dir], { encoding: "utf8" });
    totals.push(scored.trim().split("\n").at(-1));
  }
  const p = model.pricing ?? {};
  const cents = ((tokensIn * Number(p.input ?? 0) + tokensOut * Number(p.output ?? 0)) * 100) / (runs * samples.length);
  const cost = Number.isFinite(cents) ? `about ${cents.toFixed(3)} cents per agreement` : "cost unknown (no token prices listed)";
  console.log(`\n${model.id} ($${price(model)} per 1M): ${cost}`);
  for (const [i, line] of totals.entries()) console.log(`  run ${i + 1}: ${line.replace("TOTAL ", "")}`);
}
console.log(`\nOutputs in ${out}. Read the notes themselves too: the score counts clauses, not whether a note reads well.`);
