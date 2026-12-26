// The yesdoc command: check, send and read agreements from a terminal or an
// agent's shell. `npx @yesdoc/cli help` lists what it does.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { checkDraft, createClient, DEFAULT_BASE, toSelf, type Draft, type Problem } from "./index.ts";

const HELP = `yesdoc: agreements people answer and sign, as one link.

  yesdoc check <file>              Check a document. Lists what to fix, or says it is ready.
  yesdoc send <file>               Send it. To anyone but you, you confirm from your inbox first.
  yesdoc send <file> --to-me <email>
                                   Send a one-signer draft to yourself immediately. Removes CCs.
  yesdoc status <statusUrl>        Where a send stands.
  yesdoc read <link or id>         A sent document as data: parts, status, history.
  yesdoc examples                  The example agreements.
  yesdoc example <slug> [file]     Save one to start from (prints it with no file).
  yesdoc try <file> --fictional   Embed a fictional example in a URL. Never use real details.
  yesdoc skill [dir]               Save the Agent Skill (default .claude/skills/yesdoc/SKILL.md).
  yesdoc schema                    Print the schema's address.

  <file> can be - for standard input. --json prints the answer as JSON.
  --base <url> or YESDOC_URL uses another install (default ${DEFAULT_BASE}).

Docs for agents: ${DEFAULT_BASE}/llms.txt`;

// A misspelled safety flag must never fall through to a real send.
function parseCommand(argv: string[]) {
  const args: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-" || !a.startsWith("-")) args.push(a);
    else if (a === "--fictional" || a === "--json") flags.set(a, true);
    else {
      const eq = a.indexOf("=");
      const key = eq < 0 ? a : a.slice(0, eq);
      if (key === "--dry-run") throw new Usage("Use yesdoc check <file> to validate a draft without sending.");
      if (key !== "--base" && key !== "--to-me") throw new Usage("Unknown option. Run yesdoc --help to see the available options.");
      if (flags.has(key)) throw new Usage(`Give ${key} only once.`);
      const value = (eq < 0 ? argv[++i] : a.slice(eq + 1))?.trim();
      if (!value || value.startsWith("-")) throw new Usage(`${key} needs a value.`);
      flags.set(key, value);
    }
  }
  const [command, first, second] = args;
  if (flags.has("--fictional") && command !== "try") throw new Usage("--fictional only applies to yesdoc try.");
  const me = flags.get("--to-me");
  if (me !== undefined) {
    if (command !== "send") throw new Usage("--to-me only applies to yesdoc send.");
    if (typeof me !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(me)) throw new Usage("--to-me needs your email address.");
  }
  const limit = command === "example" ? 2 : ["help", "examples", "schema"].includes(command ?? "") ? 0 : 1;
  if (args.length > limit + 1) throw new Usage("Too many arguments. Run yesdoc --help to check the command.");
  const base = String(flags.get("--base") ?? process.env.YESDOC_URL ?? DEFAULT_BASE).trim();
  let url: URL;
  try { url = new URL(base); } catch { throw new Usage("Give a valid YesDoc install URL."); }
  if (!/^https?:\/\//i.test(base) || url.username || url.password || /[?#]/.test(base))
    throw new Usage("Use an HTTP or HTTPS install URL without credentials, query or fragment.");
  return { command, first, second, me, base, json: flags.has("--json"), fictional: flags.has("--fictional") };
}

export async function main(argv: string[], io = { out: (s: string) => console.log(s), err: (s: string) => console.error(s), stdin: () => readFileSync(0, "utf8") }): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    io.out(HELP);
    return 0;
  }
  let parsed: ReturnType<typeof parseCommand>;
  try {
    parsed = parseCommand(argv);
  } catch (problem) {
    if (!(problem instanceof Usage)) throw problem;
    io.err(problem.message);
    return 2;
  }
  const { command, first, second, me, base, json, fictional } = parsed;

  const readDraft = (file: string | undefined): Draft => {
    if (!file) throw new Usage("Give the document's file, or - for standard input.");
    const text = file === "-" ? io.stdin() : readFileSync(file, "utf8");
    try {
      const parsed = JSON.parse(text);
      return (parsed && typeof parsed === "object" && "document" in parsed ? parsed.document : parsed) as Draft;
    } catch (problem) {
      throw new Usage(`${file === "-" ? "Standard input" : file} is not JSON yet: ${(problem as Error).message}`);
    }
  };
  const showProblems = (problems: Problem[]) => {
    if (json) io.out(JSON.stringify({ problems }, null, 2));
    else io.err(`${problems.length === 1 ? "One thing" : `${problems.length} things`} to fix:\n${problems.map((p) => `  ${p.at}: ${p.problem}`).join("\n")}`);
    return 1;
  };

  try {
    const client = createClient({ base });
    switch (command) {
      case undefined:
      case "help":
        io.out(HELP);
        return 0;

      case "check": {
        const problems = checkDraft(readDraft(first));
        if (problems.length) return showProblems(problems);
        io.out(json ? JSON.stringify({ problems: [] }) : "Ready to send.");
        return 0;
      }

      case "send": {
        let draft = readDraft(first);
        if (me) draft = toSelf(draft, me);
        const result = await client.send(draft);
        if (result.status === "problems") return showProblems(result.problems);
        if (json) {
          io.out(JSON.stringify(result, null, 2));
          return result.status === "refused" ? 1 : 0;
        }
        if (result.status === "refused") {
          io.err(result.error);
          return 1;
        }
        if (result.status === "sent") {
          const delivery = result.mailed && result.sentTo ? `The link was emailed to ${result.sentTo}.` : "Use this link to open the agreement.";
          io.out(`Agreement ready. ${delivery}\n  ${result.page}`);
        }
        else io.out(`Check ${result.confirmSentTo} and press Send it. Nothing goes to the signer until then.\nWhere it stands:\n  yesdoc status ${result.statusUrl}`);
        return 0;
      }

      case "status": {
        if (!first) throw new Usage("Give the statusUrl that send printed.");
        const s = await client.status(first);
        if (json) io.out(JSON.stringify(s, null, 2));
        else if (s.status === "sent") io.out(s.mailed ? `Emailed. ${s.page}` : `Agreement ready. Email delivery is unconfirmed.\n  ${s.page}`);
        else if (s.status === "awaiting_sender") io.out(`Waiting for ${s.confirmSentTo} to press Send it (until ${s.expiresAt}).`);
        else io.out(s.error ?? "There is no send waiting there.");
        return s.status === "gone" ? 1 : 0;
      }

      case "read": {
        if (!first) throw new Usage("Give the document's link or id.");
        io.out(JSON.stringify(await client.read(first), null, 2));
        return 0;
      }

      case "examples": {
        const list = await client.examples();
        if (json) io.out(JSON.stringify(list, null, 2));
        else io.out(list.map((e) => `  ${e.slug.padEnd(20)} ${e.title}`).join("\n") + "\n\nSave one: yesdoc example <slug> agreement.json");
        return 0;
      }

      case "example": {
        if (!first) throw new Usage("Give the example's slug. yesdoc examples lists them.");
        const doc = JSON.stringify(await client.example(first), null, 2);
        if (second) {
          saveNew(second, doc + "\n");
          io.out(`Saved ${second}. Change it, then: yesdoc check ${second}`);
        } else io.out(doc);
        return 0;
      }

      case "try": {
        if (!fictional) throw new Usage(`A prefilled URL includes the entire draft. Use --fictional for made-up examples only, or open ${base}/try and paste the draft there.`);
        io.out(client.tryLink(readDraft(first), { fictional: true }));
        return 0;
      }

      case "skill": {
        const dir = first ?? join(".claude", "skills", "yesdoc");
        const target = join(dir, "SKILL.md");
        mkdirSync(dirname(target), { recursive: true });
        saveNew(target, skillText());
        io.out(`Saved ${target}.`);
        return 0;
      }

      case "schema":
        io.out("https://yesdoc.dev/schema/v1.json");
        return 0;

      default:
        throw new Usage(`There is no "${command}" command.\n\n${HELP}`);
    }
  } catch (problem) {
    const message = (problem as Error).message;
    io.err(problem instanceof TypeError && /fetch/i.test(message) ? `Could not reach ${base}: ${message}` : message);
    return problem instanceof Usage ? 2 : 1;
  }
}

class Usage extends Error {}

// Creation must be exclusive even if another process writes to the same path.
function saveNew(target: string, content: string) {
  try {
    writeFileSync(target, content, { flag: "wx" });
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code === "EEXIST") throw new Usage(`${target} is already there. Choose a new file or directory.`);
    throw problem;
  }
}

/** The Agent Skill: beside the built command, or in the repo's skills folder. */
function skillText(): string {
  for (const at of ["./SKILL.md", "../../../skills/yesdoc/SKILL.md"]) {
    const file = new URL(at, import.meta.url);
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  throw new Error("The skill is missing from this install of yesdoc.");
}
