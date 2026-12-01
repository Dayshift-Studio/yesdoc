# What yesdoc is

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
