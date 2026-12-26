# @yesdoc/cli

YesDoc is agent-first on both sides of an agreement. The sender’s agent can draft and check a quote, proposal, booking or change order. Once the sender approves and shares the link, the recipient’s own agent can read it, compare options and flag terms in private notes. The recipient can try choices in chat and signs personally on the YesDoc page.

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
| `yesdoc send <file>` | Uses the direct API without prior signup. Confirm other recipients from your inbox. Delivery can create or reuse an account. |
| `yesdoc send <file> --to-me <email>` | Sends a single-signer draft only to you, immediately. Removes all CCs from the trial. |
| `yesdoc status <statusUrl>` | Shows where a send stands. |
| `yesdoc read <link or id>` | Prints a sent document as data: its parts, status and history. |
| `yesdoc examples` / `yesdoc example <slug> [file]` | Lists example agreements or saves one to a new file. Existing files stay untouched. |
| `yesdoc try <file> --fictional` | Embeds the entire example in a browser URL. Use fictional data only. For real drafts use guided setup. |
| `yesdoc skill [dir]` | Saves the Agent Skill, by default to `.claude/skills/yesdoc/SKILL.md`. |

For an existing PDF, use `upload_form` in a connected chat or [upload the PDF](https://yesdoc.app/business/upload) to review its pages and fields. Direct email accepts agreements written as YesDoc parts.

Use `yesdoc check` for a local check without sending. `--help` never sends. An unknown option, extra file or repeated destination stops the command before it reads the draft.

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

If a send loses its response, look for the agreement and check the sender’s inbox before trying again. The CLI and SDK never retry a send automatically.

Every type and helper from the schema is exported too: `Doc`, `Part`, `check`, `changes`, `checkAnswers` and the rest. The JSON Schema itself is `@yesdoc/cli/schema.json`, and its permanent address is `https://yesdoc.dev/schema/v1.json`.

## Refresh a copied skill

Use `yesdoc skill ./yesdoc-update` to write the bundled skill to a new directory. Compare it with your installed `SKILL.md` and keep any local customizations when you update it. A copied skill only provides instructions. Connect in each assistant to grant access.

## For agents

Read the [YesDoc agent guide](https://yesdoc.app/agents.md). Use [guided setup](https://yesdoc.app/connect) or authenticate the existing connection at `https://yesdoc.dev/mcp` to draft agreements and review links the user received. For a received link pasted alone, call `read_agreement` once. It shows the agreement inline in chats that support MCP Apps. Otherwise give the reader the original link. Save notes with `leave_notes` only when requested. For review without an account, use `https://yesdoc.dev/mcp/reader`.
