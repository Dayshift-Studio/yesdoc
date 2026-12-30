# yesdoc

Agreements people answer and sign, as one link. Write a quote, proposal, booking or change order as data. The reader picks the options you allow, fills in what you ask, and signs on the page or in their own AI chat. The same link keeps showing where it stands after signing.

This package checks a document with the same checker the server runs, sends it, and reads it back. It works from code, from a terminal or from an agent's shell. MIT licensed, with no dependencies.

## Try it on yourself

```sh
npx yesdoc example renovation-quote agreement.json   # start from an example
npx yesdoc check agreement.json              # what to fix, or "Ready to send."
npx yesdoc send agreement.json --to-me you@example.com
```

The last command prints the agreement link and reports whether the mailer accepted the email. Open the link, answer the questions and sign as the client would.

## Commands

| Command | What it does |
| --- | --- |
| `yesdoc check <file>` | Checks a document. Each problem says where it is and how to fix it. |
| `yesdoc send <file>` | Sends it, with no account. If it goes to anyone but you, you first confirm it from your inbox. |
| `yesdoc send <file> --to-me <email>` | Sends a private trial copy to your email. It uses one signer and removes SMS delivery and CC recipients. A PDF with fields for multiple signers needs a single-signer layout for this trial. |
| `yesdoc status <statusUrl>` | Shows where a send stands. |
| `yesdoc read <link or id>` | Prints a sent document as data: its parts, status and history. |
| `yesdoc examples` / `yesdoc example <slug> [file]` | Lists the examples, prints one or saves it to a new file. Existing files are preserved. |
| `yesdoc try <file>` | Prints a link that opens the document in a browser for whoever opens it to send to themselves. |
| `yesdoc skill [dir]` | Saves the Agent Skill, by default to `.claude/skills/yesdoc/SKILL.md`. |

`<file>` can be `-` to read standard input. `--json` prints answers as JSON. `--base <url>` or `YESDOC_URL` points at another install.

## In code

```ts
import { createClient, checkDraft, toSelf } from "yesdoc";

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

The client gives each request 30 seconds by default. Use `createClient({ timeoutMs: 60000 })` to allow a minute. A timeout, connection failure, server error or unreadable success response can happen after the server accepts a send. In that case `send` throws and never retries automatically. Check your agreements and inbox before trying again. If you have a `statusUrl`, call `yesdoc.status(statusUrl)` to check progress.

The package also exports the schema types and helpers, including `Doc`, `Part`, `check`, `changes` and `checkAnswers`. The JSON Schema itself is `yesdoc/schema.json`, and its permanent address is `https://yesdoc.dev/schema/v1.json`.

## For agents

Read the [YesDoc agent guide](https://yesdoc.app/agents.md). Connect once at `https://yesdoc.dev/mcp` to draft agreements and review links the user received. For a received link, call `read_agreement` then `leave_notes` in the same turn. Use `notes: []` when there is nothing to flag. Chats that support MCP Apps can display the agreement inline. Otherwise give the reader the private notes link or the original agreement if there are no notes. For review without an account, use `https://yesdoc.dev/mcp/reader`.
