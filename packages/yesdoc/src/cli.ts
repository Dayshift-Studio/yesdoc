// The yesdoc command: check, send and read agreements from a terminal or an
// agent's shell. `npx yesdoc help` lists what it does.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { checkDraft, createClient, DEFAULT_BASE, toSelf, type Draft, type Problem } from "./index.ts";

const HELP = `yesdoc: agreements people answer and sign, as one link.

  yesdoc check <file>              Check a document. Lists what to fix, or says it is ready.
  yesdoc send <file>               Send it. To anyone but you, you confirm from your inbox first.
  yesdoc send <file> --to-me <email>
                                   Send it to yourself to answer and sign, at once. The way to try it.
  yesdoc status <statusUrl>        Where a send stands.
  yesdoc read <link or id>         A sent document as data: parts, status, history.
  yesdoc examples                  The example agreements.
  yesdoc example <slug> [file]     Save to a new file, or print the example without a file.
  yesdoc try <file>                A link to open in a browser that sends it to whoever opens it.
  yesdoc skill [dir]               Save the Agent Skill (default .claude/skills/yesdoc/SKILL.md).
  yesdoc schema                    Print the schema's address.

  <file> can be - for standard input. --json prints the answer as JSON.
  --base <url> or YESDOC_URL uses another install (default ${DEFAULT_BASE}).

Docs for agents: ${DEFAULT_BASE}/llms.txt`;

export async function main(argv: string[], io = { out: (s: string) => console.log(s), err: (s: string) => console.error(s), stdin: () => readFileSync(0, "utf8") }): Promise<number> {
  // Parse the entire invocation before reading a document or contacting an
  // install. A typo in a private trial or a request for help must never send.
  const usage = (message: string) => { io.err(message); return 2; };
  const flags = new Map<string, string>();
  const args: string[] = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") { args.push(...argv.slice(i + 1)); break; }
    if (a === "-h" || a === "--help") { io.out(HELP); return 0; }
    if (a === "--json") { json = true; continue; }
    if (a === "-" || !a.startsWith("-")) { args.push(a); continue; }
    const [name] = a.split("=", 1);
    if (name !== "--base" && name !== "--to-me") return usage("Unknown option. See yesdoc help.");
    if (flags.has(name)) return usage(`Give ${name} only once.`);
    const value = (a.includes("=") ? a.slice(name.length + 1) : argv[++i])?.trim();
    if (!value || value.startsWith("--") || value === "-h") return usage(`${name} needs a value.`);
    flags.set(name, value);
  }
  const [command, first, second] = args;
  if (flags.has("--to-me") && command !== "send") return usage("--to-me only applies to send.");
  const maxArgs = command === "example" ? 3 : ["help", "schema", "examples"].includes(command ?? "") ? 1 : 2;
  if (args.length > maxArgs) return usage("Too many arguments. See yesdoc help.");
  const base = flags.get("--base") ?? (process.env.YESDOC_URL?.trim() || DEFAULT_BASE);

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
        const me = flags.get("--to-me");
        if (me !== undefined) {
          if (typeof me !== "string" || !me.includes("@")) throw new Usage("--to-me needs your email address.");
          draft = toSelf(draft, me);
        }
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
        if (second && existsSync(second)) throw new Usage(`${second} is already there. Choose a new file for the example.`);
        const doc = JSON.stringify(await client.example(first), null, 2);
        if (second) {
          writeFileSync(second, doc + "\n", { flag: "wx" });
          io.out(`Saved ${second}. Change it, then: yesdoc check ${second}`);
        } else io.out(doc);
        return 0;
      }

      case "try": {
        io.out(client.tryLink(readDraft(first)));
        return 0;
      }

      case "skill": {
        const dir = first ?? join(".claude", "skills", "yesdoc");
        const target = join(dir, "SKILL.md");
        if (existsSync(target)) throw new Usage(`${target} is already there. Remove it first to replace it.`);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, skillText(), { flag: "wx" });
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

/** The Agent Skill: beside the built command, or in the repo's skills folder. */
function skillText(): string {
  for (const at of ["./SKILL.md", "../../../skills/yesdoc/SKILL.md"]) {
    const file = new URL(at, import.meta.url);
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  throw new Error("The skill is missing from this install of yesdoc.");
}
