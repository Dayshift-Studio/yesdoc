# @yesdoc/cli

YesDoc is agent-first on both sides of an agreement. The sender’s agent can draft and check a quote, proposal, booking or change order. Once the sender approves and shares the link, the recipient’s own agent can read it, compare options and flag terms in private notes. The recipient chooses and signs personally in a supported chat or in a browser.

This CLI and SDK check, send and read agreements from code, a terminal or an agent’s shell. For private notes and inline review, use the [YesDoc connector](#for-agents). The package is MIT licensed, with no dependencies.

## Quick start

With Node.js 18 or later, run `npx @yesdoc/cli --help`. To keep the `yesdoc` command available in your terminal, install it once with `npm install -g @yesdoc/cli`.

## Try it on yourself

```sh
npx @yesdoc/cli example renovation-quote agreement.json   # start from an example
npx @yesdoc/cli check agreement.json              # what to fix, or "Ready to send."
npx @yesdoc/cli send agreement.json --to-me you@example.com
```

The last command prints the agreement link and reports whether the mailer accepted the email. Open the link, answer the questions and sign as the client would.

## Commands

| Command | What it does |
| --- | --- |
| `yesdoc check <file>` | Checks a document. Each problem says where it is and how to fix it. |
| `yesdoc send <file>` | Sends it, with no account. If it goes to anyone but you, you first confirm it from your inbox. |
| `yesdoc send <file> --to-me <email>` | Sends it to yourself, at once. |
| `yesdoc status <statusUrl>` | Shows where a send stands. |
| `yesdoc read <link or id>` | Prints a sent document as data: its parts, status and history. |
| `yesdoc examples` / `yesdoc example <slug> [file]` | Lists the example agreements, or saves one to start from. |
| `yesdoc try <file>` | Prints a link that opens the document in a browser for whoever opens it to send to themselves. |
| `yesdoc skill [dir]` | Saves the Agent Skill, by default to `.claude/skills/yesdoc/SKILL.md`. |

`<file>` can be `-` to read standard input. `--json` prints answers as JSON. `--base <url>` or `YESDOC_URL` points at another install.

## In code

Install the JavaScript SDK in your project with `npm install @yesdoc/cli`.

```ts
import { createClient, checkDraft, toSelf } from "@yesdoc/cli";

const draft = {
  title: "Kitchen repaint",
  from: { name: "Ada Painting", email: "ada@example.com" },
  to: { name: "Sam Rivera" },
  date: "2026-12-06",
  currency: "CAD",
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  parts: [
    { kind: "lines", id: "work", items: [
      { id: "walls", text: "Walls and ceiling", qty: 1, unitCents: 90000 },
      { id: "trim", text: "Trim and doors", qty: 1, unitCents: 35000, kind: "optional" },
    ] },
  ],
};

checkDraft(draft); // [] when it is ready

const yesdoc = createClient();
const result = await yesdoc.send(draft);
// { status: "awaiting_sender", confirmSentTo, statusUrl }: ada confirms from her inbox, then Sam gets the link
// { status: "sent", page }: sent at once, as when it goes to the sender's own address (toSelf)
// { status: "problems", problems }: nothing was sent
```

Every type and helper from the schema is exported too: `Doc`, `Part`, `check`, `changes`, `checkAnswers` and the rest. The JSON Schema itself is `@yesdoc/cli/schema.json`, and its permanent address is `https://yesdoc.dev/schema/v1.json`.

## For agents

Read the [YesDoc agent guide](https://yesdoc.app/agents.md). Connect once at `https://yesdoc.dev/mcp` to draft agreements and review links the user received. For a received link, call `read_agreement` then `leave_notes` in the same turn. Use `notes: []` when there is nothing to flag. Chats that support MCP Apps can display the agreement inline. Otherwise give the reader the private notes link or the original agreement if there are no notes. For review without an account, use `https://yesdoc.dev/mcp/reader`.
