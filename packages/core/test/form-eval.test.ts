// The forms eval, as a test: every place on every eval form that can be read
// is found, nothing else is, and each form signs into a clean, sealed PDF
// with its words kept and each place filled. `npm run eval:forms` prints it.
import assert from "node:assert/strict";
import test from "node:test";

import { evalForms } from "../eval/forms.ts";
import { score, totals } from "../eval/score.ts";
import { signAndCheck } from "../eval/sign.ts";
import { kindOf, readForm, type Decide } from "../src/form.ts";
import { decideFromEnv, jevDecide, readAnswer } from "../src/jev.ts";

test("the forms eval: every place is found, and nothing that is not one", async () => {
  const forms = (await evalForms()).filter((form) => !form.needsEyes && !form.needsModel);
  const scores = [];
  for (const form of forms) scores.push(await score(form));
  for (const one of scores) {
    assert.deepEqual(one.missed, [], `${one.name} missed places`);
    assert.deepEqual(one.wrongKind.map((wrong) => wrong.found.label), [], `${one.name} read places as the wrong kind`);
    assert.deepEqual(one.extra.map((spot) => spot.label), [], `${one.name} found places that are not there`);
  }
  const sum = totals(scores);
  assert.ok(sum.expected >= 100);
  assert.equal(sum.right, sum.expected);
});

test("the forms eval: each form signs into a clean PDF with every place filled", async () => {
  for (const form of (await evalForms()).filter((one) => !one.needsEyes && !one.needsModel)) assert.deepEqual((await signAndCheck(form)).problems, [], form.name);
});

test("a label says what goes on a line only when it is for a signer", () => {
  for (const [label, kind] of [
    ["Signature of Buyer", "signature"],
    ["(Seller)", "signature"],
    ["By:", "signature"],
    ["Witness signature / date", "signature"],
    ["Buyer's Initials", "initials"],
    ["Initial here", "initials"],
    ["Initial deposit", undefined],
    ["Initial payment due", undefined],
    ["Initial Balance", undefined],
    ["Initial Date of Occupancy", undefined],
    ["Paraphes de l’acheteur", "initials"],
    ["Initiales du vendeur", "initials"],
    ["Fait le", "date"],
    ["Signé le", "date"],
    ["Date de signature", "date"],
    ["Nom en lettres moulées", "name"],
    ["L'acheteuse 2", "signature"],
    ["Témoin", "signature"],
    ["Date de naissance", undefined],
    ["Fait à", undefined],
    ["Adresse de l'acheteur", undefined],
    ["Nom de la société", undefined],
    ["Date (mm/dd/yyyy)", "date"],
    ["Date signed", "date"],
    ["Print Name of Witness", "name"],
    ["Name:", "name"],
    ["Date of birth", undefined],
    ["Move-in date", undefined],
    ["Address of Seller", undefined],
    ["Name of condominium corporation", undefined],
    ["SIGNED AND DATED at", undefined],
    ["2. The Buyer will pay a deposit of $", undefined],
    ["Owner occupied since:", undefined],
  ] as const)
    assert.equal(kindOf(label), kind, label);
});

// A stand-in for the decision model: it knows French, and reads the nearest words of each question.
const french: Decide = async ({ questions }) => {
  const answers: Record<string, { choice: string; probability: number }> = {};
  for (const [name, question] of Object.entries(questions)) {
    const nearest = /nearest first: "([^"]*)"/.exec(question.instructions)?.[1] ?? "";
    const choice = /paraphe/i.test(nearest) ? "initials" : /signature|^vendeur/i.test(nearest) ? "signature" : /^date$|fait le/i.test(nearest) ? "date" : /^nom /i.test(nearest) ? "name" : "other";
    answers[name] = { choice, probability: 0.93 };
  }
  return answers;
};

test("the rules recognize French signing labels even when the decision model is unsure or unavailable", async () => {
  const form = (await evalForms()).find((one) => one.name === "french")!;
  const byRule = await score(form);
  assert.deepEqual([byRule.right, byRule.expected, byRule.extra.length], [6, 6, 0]);
  assert.equal((await readForm(form.bytes)).decidedBy, "rules");
  const byModel = await score(form, french);
  assert.deepEqual([byModel.right, byModel.expected, byModel.extra.length], [6, 6, 0]);
  assert.equal((await readForm(form.bytes, { decide: french })).decidedBy, "model");
  // It can also say a line our rules took is not for signing, but only when very sure.
  const none = await score(form, async ({ questions }) => Object.fromEntries(Object.keys(questions).map((name) => [name, { choice: "other", probability: 0.97 }])));
  assert.equal(none.right + none.extra.length, 0);
  const doubt = await score(form, async ({ questions }) => Object.fromEntries(Object.keys(questions).map((name) => [name, { choice: "other", probability: 0.9 }])));
  assert.equal(doubt.right, 6);
  // And it can't turn a signature our rules read into a date, however sure it says it is.
  const swapped = await score(form, async ({ questions }) => Object.fromEntries(Object.keys(questions).map((name) => [name, { choice: "date", probability: 1 }])));
  assert.equal(swapped.wrongKind.filter((wrong) => /Signature du vendeur/.test(wrong.found.label)).length, 0);
  // A rule with no words by it stays no place, whatever the model says (it once made a table's divider "initials").
  const table = (await evalForms()).find((one) => one.name === "table")!;
  const eager = await score(table, async ({ questions }) => Object.fromEntries(Object.entries(questions).map(([name, one]) => [name, { choice: /: none\./.test(one.instructions) ? "initials" : "other", probability: 0.85 }])));
  assert.deepEqual([eager.right, eager.extra.length], [6, 0]);
  // Unsure, answering nonsense, or failing: the rules' reading stands.
  for (const weak of [
    async ({ questions }: Parameters<Decide>[0]) => Object.fromEntries(Object.keys(questions).map((name) => [name, { choice: "other", probability: 0.4 }])),
    async ({ questions }: Parameters<Decide>[0]) => Object.fromEntries(Object.keys(questions).map((name) => [name, { choice: "stamp", probability: 0.99 }])),
    async () => {
      throw new Error("down");
    },
  ] as Decide[]) {
    const read = await readForm(form.bytes, { decide: weak });
    assert.deepEqual(read.spots, (await readForm(form.bytes)).spots);
  }
  assert.equal((await readForm(form.bytes, { decide: async () => { throw new Error("down"); } })).decidedBy, "rules");
});

test("Jev is asked through the gateway, only when a host turns it on", async () => {
  assert.equal(decideFromEnv({ AI_GATEWAY_API_KEY: "k" }), undefined);
  assert.equal(decideFromEnv({ YESDOC_JEV: "1" }), undefined);
  const sent: { url: string; init: RequestInit }[] = [];
  const decide = decideFromEnv({ YESDOC_JEV: "1", AI_GATEWAY_API_KEY: "key" }, (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ answers: { q0: { type: "choice", choice: "signature", probability: 0.9 }, q1: { type: "choice", value: "date", probabilities: { date: 0.7 } }, q2: { nothing: true } } }));
  }) as typeof fetch)!;
  const answers = await decide({ state: "s", questions: { q0: { type: "choice", instructions: "i", options: { signature: "x" } } } });
  assert.deepEqual(answers, { q0: { choice: "signature", probability: 0.9 }, q1: { choice: "date", probability: 0.7 } });
  assert.equal(sent[0]!.url, "https://ai-gateway.vercel.sh/v1/evaluate");
  assert.equal((sent[0]!.init.headers as Record<string, string>).authorization, "Bearer key");
  const body = JSON.parse(String(sent[0]!.init.body));
  assert.equal(body.model, "typesafe-ai/jev");
  assert.deepEqual(body.questions.q0, { type: "choice", instructions: "i", criteria: { signature: "x" } });
  // A TypeSafe key goes to TypeSafe's own API, never to the gateway, and wins when both are set.
  const own = decideFromEnv({ YESDOC_JEV: "1", TYPESAFE_AI_API_KEY: "ts", AI_GATEWAY_API_KEY: "key" }, (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify({ model: "jev-1.13.0", answers: { q0: { type: "choice", choice: "date", confidence: 1, probabilities: { date: 0.82, other: 0.18 } } } }));
  }) as typeof fetch)!;
  assert.deepEqual(await own({ state: "s", questions: {} }), { q0: { choice: "date", probability: 0.82 } });
  assert.equal(sent[1]!.url, "https://api.typesafe.ai/v1/systemone");
  assert.equal((sent[1]!.init.headers as Record<string, string>).authorization, "Bearer ts");
  assert.equal(JSON.parse(String(sent[1]!.init.body)).model, "jev-latest");
  assert.deepEqual(readAnswer({ answer: "name" }), { choice: "name", probability: 1 });
  for (const probability of [1.1, -1, NaN, Infinity, "0.95", null]) {
    assert.equal(readAnswer({ choice: "name", probability }), undefined);
    assert.equal(readAnswer({ choice: "date", probabilities: { date: probability }, confidence: 1 }), undefined);
  }
  await assert.rejects(jevDecide({ apiKey: "k", fetch: (async () => new Response("no", { status: 500 })) as typeof fetch })({ state: "", questions: {} }));
});

test("a refused TypeSafe key falls back to the gateway and stays there", async () => {
  const urls: string[] = [];
  const decide = decideFromEnv({ YESDOC_JEV: "1", TYPESAFE_AI_API_KEY: "ts", AI_GATEWAY_API_KEY: "gw" }, (async (url: string) => {
    urls.push(url);
    if (url.includes("typesafe.ai")) return new Response('{"error":"billing_error"}', { status: 402 });
    return new Response(JSON.stringify({ answers: { q0: { type: "choice", choice: "date", probabilities: { date: 0.9 } } } }));
  }) as typeof fetch)!;
  assert.deepEqual(await decide({ state: "s", questions: {} }), { q0: { choice: "date", probability: 0.9 } });
  assert.deepEqual(await decide({ state: "s", questions: {} }), { q0: { choice: "date", probability: 0.9 } });
  assert.equal(urls.length, 3);
  assert.ok(urls[0]!.includes("typesafe.ai") && !urls[1]!.includes("typesafe.ai") && !urls[2]!.includes("typesafe.ai"));
  // Any other failure is still a failure.
  const broken = decideFromEnv({ YESDOC_JEV: "1", TYPESAFE_AI_API_KEY: "ts", AI_GATEWAY_API_KEY: "gw" }, (async () => new Response("no", { status: 500 })) as typeof fetch)!;
  await assert.rejects(broken({ state: "s", questions: {} }));
});
