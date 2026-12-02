// What this install says to an agent: /llms.txt, /agents.md and the schema
// at its public address. Written from the install's own settings, so an
// agent is only told about what this install will really do.

import type { DocInput } from "@yesdoc/core";

/** The schema's permanent address. It is the same on every install. */
export const SCHEMA_ID = "https://yesdoc.dev/schema/v1.json";

export type AgentFacts = {
  publicUrl: string;
  /** This install takes a first send with no account (POST /api/send). */
  openSend: boolean;
  /** This install has the connector on (MCP at /mcp, with the business's connector key). */
  connector: boolean;
  /** Demo mode: nothing signed here proves who signed. */
  demo: boolean;
  sample: DocInput;
};

export function llmsTxt({ publicUrl, openSend, connector }: AgentFacts): string {
  return `# yesdoc

> yesdoc turns an agreement into one link. You write the agreement as data (a list of parts), the reader makes the choices the sender allowed and signs with a one-time code, and the same link keeps showing where the agreement stands afterwards: change orders, invoices and payments, each with a sealed PDF.

Use yesdoc when someone needs a quote, proposal, scope of work or other agreement accepted and signed, above all when the reader should pick options, quantities or dates before signing. You write parts, never markup or a PDF.

## For agents

- [How to write and send a document](${publicUrl}/agents.md): the parts, a full sample, ${openSend ? "the one call that sends it, " : ""}and how to read a document back as data.
- [The document schema](${publicUrl}/schema/v1.json): JSON Schema 2020-12. Its permanent address is ${SCHEMA_ID}.
- [A sample document](${publicUrl}/sample.json): a realtor's listing proposal with a package choice, an optional extra, fields and an acknowledgement.
${connector ? `- The connector: this install speaks the Model Context Protocol at \`${publicUrl}/mcp\`, for a business that has connected its assistant (by signing in where this install has accounts, or with a connector key). Its tools check a document, propose one, propose a revision or change order, and read documents back. A person reviews and sends.\n` : ""}
## Reading a document

- Every document link \`${publicUrl}/d/<id>\` has the same document as data at \`${publicUrl}/d/<id>/doc.json\`: its parts, status, history, what changed since the last revision, and billing.

## Source

- [github.com/Dayshift-Studio/yesdoc](https://github.com/Dayshift-Studio/yesdoc): the schema and its checker are the MIT package \`@yesdoc/schema\`.
`;
}

export function agentsMd({ publicUrl, openSend, connector, demo, sample }: AgentFacts): string {
  const send = openSend
    ? `## Send it

One call, with no account and no key:

\`\`\`http
POST ${publicUrl}/api/send
Content-Type: application/json

{ "document": { ...the document... } }
\`\`\`

\`document.from.email\` is required here: it is the sender, the person you are working for. The answer is \`202\`:

\`\`\`json
{
  "status": "awaiting_sender",
  "confirmSentTo": "d•••@example.com",
  "statusUrl": "${publicUrl}/api/send/<token>",
  "expiresAt": "..."
}
\`\`\`

Nothing has gone to the signer yet. yesdoc emailed the sender a link, and the document is sent when they open it and press **Send it**. Tell the person to check that inbox. This step is what stands in for an account: it shows the sender owns the address the document says it is from.

\`GET statusUrl\` answers \`{ "status": "awaiting_sender" }\` until then, and after it \`{ "status": "sent", "page": "${publicUrl}/d/<id>", "data": "${publicUrl}/d/<id>/doc.json" }\`. Give the person the \`page\` link. The signer is emailed the same link.

If the document has something to fix, the answer is \`400\` with every problem and where it is. Fix them and post again:

\`\`\`json
{ "problems": [{ "at": "parts[2].items[0].unitCents", "problem": "\\"unitCents\\" must be a whole number of cents: 24000 for $240.00." }] }
\`\`\`

Limits: 5 sends an hour per sender address, and the confirmation link lasts 48 hours. Revising a sent document, change orders and invoices are done by the business on its own yesdoc install for now, not through this call.${
        demo ? "\n\nThis install is in demo mode: the answer also carries the confirmation link itself as `demoConfirm`, and nothing signed here proves who signed." : ""
      }
`
    : `## Send it

This install does not take sends from outside. The business signs in at ${publicUrl}/business, chooses **New document**, then **Write it as parts**, and pastes the document there.
`;

  return `# yesdoc for agents

yesdoc turns an agreement into one link. You write it as data, the reader answers and signs on the page, and the link keeps showing where the agreement stands afterwards.

## Write the document

A document is one JSON object that follows the schema at ${publicUrl}/schema/v1.json (permanent address: ${SCHEMA_ID}). Leave \`id\` out when you send: the server sets it. To check a document against the schema file yourself, add any \`id\`.

\`\`\`json
${JSON.stringify(sample, null, 2)}
\`\`\`

The rules that matter:

- **Never write a total.** Money is whole cents (\`45000\` is $450.00). The server adds the lines up, with tax from \`tax.bps\` (500 is 5%).
- **Every part and every line has an \`id\`,** used once in the document: letters, digits, \`.\`, \`-\` and \`_\`.
- **One signer for now.** \`signers[0].email\` is where the one-time code goes. The signer never types it and the page only shows it masked.
- **Dates are \`YYYY-MM-DD\`.** \`currency\` is three capital letters.

### Parts

| \`kind\` | What it is | What the reader does |
| --- | --- | --- |
| \`heading\` | A title above the parts that follow | Reads |
| \`text\` | Words to read; blank lines split paragraphs | Reads |
| \`notice\` | Words the sender is required to show, such as a cancellation right | Reads |
| \`lines\` | Priced lines | Ticks extras, picks one per group, changes a quantity |
| \`choice\` | A question with set answers and no price | Picks one |
| \`field\` | \`text\`, \`number\` or \`date\` | Fills it in |
| \`acknowledge\` | A statement | Ticks it before signing |

A line in a \`lines\` part is \`fixed\` unless you say otherwise:

- \`"kind": "optional"\`: the reader can tick it on or off. \`on\` is where it starts.
- \`"kind": "choice"\` with a \`group\`: the reader picks exactly one line per group. Mark the one to start with \`"on": true\`.
- \`"qtyRange": { "min": 1, "max": 6 }\`: the reader may change the quantity inside that range.

Give the reader real choices where the sender has them (a package, an add-on, how many, which date). That is what yesdoc is for: the reader settles the details on the page instead of by email, and signs exactly what they picked.

${send}${
    connector
      ? `
## With the connector

A business that uses this install can connect its assistant: add \`${publicUrl}/mcp\` as a connector, and where this install has accounts it asks the business to sign in and allow it (OAuth); otherwise the business gives it a connector key to send as a bearer token. The assistant then works over the Model Context Protocol. Its tools are \`get_schema\`, \`check_document\`, \`propose_document\`, \`propose_revision\`, \`list_documents\` and \`get_document\`. Nothing a tool does reaches a signer: each proposal waits for the business to review and send. This is also how a sent document is revised and how a change order is proposed after signing.
`
      : ""
  }
## Read a document back

\`GET ${publicUrl}/d/<id>/doc.json\` gives what the page gives, for anyone holding the link:

- \`status\`: \`open\`, \`frozen\` (the reader is at the signing step) or \`signed\`.
- \`document\`: the parts in force, with the signer's address masked.
- \`asItStarts\`: the totals before the reader changes anything, and what is still to answer.
- \`changed\`: what the last revision changed, as plain sentences. Add \`?since=<revision>\` to compare from an earlier one.
- \`history\`: sent, revised, signed, change orders, invoices and payments, in order.
- \`signed\`, \`changeOrder\` and \`billing\` when there is one, with links to the sealed PDFs.

You cannot sign for the reader. Signing is done by the person, on the page, with a code sent to their address.

## After signing

The link stays alive. The business can propose a change order (the signed version stands until the signer signs the change), send invoices under the signed total and record payments. Each step has its own sealed PDF, and \`doc.json\` shows all of it. Anyone can check a sealed PDF at ${publicUrl}/check.
`;
}

export function robotsTxt(): string {
  return ["User-agent: *", "Allow: /$", "Allow: /llms.txt", "Allow: /agents.md", "Allow: /sample.json", "Allow: /schema/", "Disallow: /", ""].join("\n");
}
