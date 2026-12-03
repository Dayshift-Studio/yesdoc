# @yesdoc/schema

The parts a yesdoc document is made of, and a checker whose errors say what to fix. MIT, no dependencies. It runs in a browser, on a server or in an agent's sandbox.

- [`yesdoc.schema.json`](yesdoc.schema.json) is the document as JSON Schema (2020-12), for any tool or agent that reads one. Its permanent address is `https://yesdoc.dev/schema/v1.json`.
- `check(doc)` returns a list of problems. An empty list means the document is valid.
- `changes(before, after)` tells what changed between two revisions as plain sentences, such as `"Staging" is now $250.00 each, was $300.00.`, each with the id of the part or line it is about.
- `checkAnswers(doc, answers, { complete })` checks what a reader picked and filled in against what the sender allowed. With `complete`, it also lists what is still to answer before signing.

```ts
import { check } from "@yesdoc/schema";

check({ yesdoc: 1, id: "q1", title: "Quote", parts: [{ kind: "lines", id: "work", items: [{ id: "labour", text: "Labour", qty: 4, unitCents: "95" }] }] });
// [ { at: "(document)", problem: 'A document is missing "from". Add it.' },
//   ...
//   { at: "parts[0].items[0].unitCents", problem: '"unitCents" must be a whole number of cents: 24000 for $240.00.' } ]
```

## Parts

| Kind | What it is | What the reader does |
| --- | --- | --- |
| `heading` | A title above the parts that follow | Reads |
| `text` | Words to read | Reads |
| `notice` | Words the sender is required to show | Reads |
| `lines` | Priced lines: fixed, optional, or one of a group | Ticks extras, picks one per group, changes a quantity within the sender's range |
| `choice` | A question with set answers and no price | Picks one |
| `field` | Text, a whole number or a date | Fills it in |
| `acknowledge` | A statement | Ticks it before signing |

Nothing in a document is a total. Money is whole cents, and the server works totals out when it freezes a version.

The checker also holds the rules JSON Schema cannot say: ids are used once across parts and lines, `picked` names an option, a quantity starts inside its range, a group starts with at most one line on, and dates are real. The tests run every sample through both the checker and the schema file (with Ajv) so the two stay in step.
