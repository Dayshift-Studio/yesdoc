# Neutral notes (exploration)

YesDoc's own reader writes one set of notes that both sides see: the sender before sending, the signer beside the parts. Neither can edit or hide them. Each note quotes the clause it is about, and the quote is checked word for word against the document, so a note on something the document doesn't say is dropped before anyone sees it.

- `prompt.md`: the reader's instructions (two-sided: what each side takes on).
- `prompt-v2.md`: the earlier one-list version, kept for comparison.
- `samples/`: a buyer agreement as an uploaded PDF (with a line written to AI readers), a web build as YesDoc parts, and the plain renovation quote from the examples.
- `truth.json`: what a careful reader must catch in each.
- `check.mjs`: drops notes whose quote is not in the document, flags advice words, scores against the truth. `node check.mjs runs/v4/sonnet`
- `run.mjs`: runs the reader through Vercel AI Gateway for any models, three times each, and scores every run. `AI_GATEWAY_API_KEY=... node run.mjs --list` shows the models and prices; `node run.mjs luna haiku qwen3.8-flash` runs them; `--check` adds a second pass that looks for a missed clause.
- `runs/`: what each model wrote, by prompt version.

Results of 2026-12-03 are in the exploration doc linked from the PR.

Runs: v1 one list; v2 one list told to cover the sender; v3 two sides; v4 two sides with names, not "you". `prompt.md` has two more lines than v4 (interest inside payment terms counts; an empty side is normal), not yet run. The runs were made by models standing in for an API call, one run each, so treat the scores as a first look.

Exploration doc: https://claude.ai/artifact/J7R3rEijhmnX45J3sp78Rj

In the product: the prompt and checks now live in `apps/demo/src/plain-read.ts` ("YesDoc's plain read"), with the model chosen here. Change both together, and bump `READ_VERSION` there so agreements are read again under the new rules.
