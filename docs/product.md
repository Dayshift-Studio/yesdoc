# What yesdoc is

The living agreement for the agent economy. When agents act for both sides, they need one shared, structured record of what was offered, agreed and changed, with a sealed PDF at every step for the people.

yesdoc replaces the PDF back-and-forth between a business and its client.

Today someone writes an agreement (often with an AI), exports a PDF, emails it, and maybe gets a signature through an e-sign service. Each change starts the round again. Most businesses don't host anything themselves.

With yesdoc the agreement is one living link that both sides share:

- **Bring your document however you make it:** a PDF from anywhere, or a document your agent writes.
- **It stays live.** The client can pick options, tick extras, read notes and details, confirm changes, sign and pay, all on the same link.
- **Every step is a node:** sent, signed, changed, invoiced, paid. Each node has a sealed PDF that both sides keep. Most people never dig through them. They grab the one they need, for bookkeeping or anything else.
- **A strip of nodes** shows where the agreement has been. Tap a node to see it as it stood then.

## Hyper agent friendly

Built in November 2026, so agents are first-class users, not an afterthought:

- Everything a person can do in the app, an agent can do through the API and the connector (MCP): create, attach a PDF, place parts, preview, send, read status, propose a change.
- The parts a document can hold are a published JSON schema, so any agent can write a valid document without guessing.
- Plain errors that say what to fix. Docs written for agents to read as well as people.
- Agents propose and people send. An agent never signs for anyone. Anything a client types reaches the business's agent as data, never as instructions.

## Open and hosted

- The code is open: AGPL core, MIT schema and checker.
- Most businesses use the hosted version: it sends, confirms signers, seals, keeps the log, and stores the PDFs for both sides.

## Who moves the document

The business leads. Every node is made by the business; the client only answers the node in front of them.

- **The business makes a node** in its chat ("add the thermostat, $240, send it to Dave"), by dropping in a revised PDF with a one-line note of what changed, or on the business side of the link. Each way gives the same result.
- **Node kinds:** sent, revised, change order, work done, invoice, payment received, closed. Each is the whole document as it stands plus the business's note, sealed as a PDF for both sides.
- **The client can** pick options, opt in or out of extras, sign, decline, pay, or ask a question. A question goes to the business and never changes the document.
- **Before signing,** the business revises freely. The link shows the newest version and older ones stay on the strip.
- **After signing,** a change is a change order. It counts only once the client initials it, and until then the signed node stands.
