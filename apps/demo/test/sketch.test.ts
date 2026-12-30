import assert from "node:assert/strict";
import test from "node:test";

import { BLOCKS, FAMILIES, blockById, familyQuestions } from "@yesdoc/core";
import { applyMoves, check, draftShape, type DraftInput } from "@yesdoc/schema";

import { createSketcher, detailQuestions, factsOf, movesFrom, notYetIn, QUESTIONS, readByRule, seedMoves, SHOW, sketchFrom, sketchNote, stillToCome } from "../src/sketch.ts";

const BRIEF = "Wedding photos for Sarah and Tom, three packages from $2,500 to $6,000, 30% deposit to hold the date, album as an extra, no refunds inside 60 days";

/** Six briefs from different kinds of work, with the block a careful reader picks for each family. */
const BRIEFS: [string, Record<string, string>][] = [
  [BRIEF, { price: "tiers", extras: "add-ons", pay: "deposit", cancel: "refund-ladder" }],
  ["Kitchen reno for the Parks, fixed quote 48k, paid in 3 stages, they need to clear the kitchen and give access, changes quoted in writing, 2 year workmanship warranty", { price: "quote", pay: "milestones", client: "client-provides", changes: "change-orders", risk: "warranty" }],
  ["Monthly bookkeeping retainer for a dental clinic, $900 a month, 12 month term that renews, 30 days notice to end, invoices net 15 with 2% late fee", { price: "recurring", pay: "net-terms", late: "late-fee", when: "term", cancel: "notice" }],
  ["Buyer agency agreement for the Lees, 2.5% commission paid at closing, conditional on financing and inspection within 10 days", { price: "commission", conditions: "conditions" }],
  ["Dog walking for Max, 5 days a week at $25 a walk, cancel with a week's notice", { price: "recurring", cancel: "notice" }],
  ["Logo and brand guide for a cafe, $3,500, half up front half on delivery in 4 weeks, they own the files once paid, liability limited to fees", { price: "quote", pay: "deposit", when: "delivery", rights: "ownership-on-payment", risk: "liability-cap" }],
];

test("the library: every block has a unique id, sits in its family, and its parts are sound with or without numbers", () => {
  assert.equal(new Set(BLOCKS.map((block) => block.id)).size, BLOCKS.length);
  assert.ok(BLOCKS.length >= 25, `${BLOCKS.length} blocks`);
  const questions = familyQuestions();
  for (const family of FAMILIES) {
    assert.deepEqual(Object.keys(questions[family.key]!.options), [...family.blocks.map((block) => block.id), family.none.id]);
    for (const block of family.blocks) {
      assert.equal(block.family, family.key);
      for (const values of [{}, factsOf(BRIEFS.map(([brief]) => brief).join(". ")).values]) {
        const parts = block.parts(values, { kind: "photography" });
        assert.equal(parts[0]!.id, family.key, `${block.id}: its first part takes the family's key`);
        const doc = { yesdoc: 1, id: "d", title: "T", from: { name: "A" }, to: { name: "B" }, date: "2026-12-04", currency: "CAD", signers: [{ id: "s", name: "B", email: "b@example.com" }], parts };
        assert.deepEqual(check(doc).filter((one) => !/unitCents|more than 0|total/.test(one.problem)), [], `${block.id} with ${JSON.stringify(values).slice(0, 60)}`);
        assert.ok(block.look(values, { kind: "other" }).look);
      }
    }
  }
});

test("numbers go where the words tie them, and nowhere else", () => {
  const { values, who } = factsOf(BRIEF);
  assert.equal(values.count, 3);
  assert.deepEqual(values.prices, [250000, 600000]);
  assert.equal(values.deposit, 30);
  assert.deepEqual(values.rungs, [{ before: 60 }, { before: 0, percent: 0 }]);
  assert.equal(values.extra, "album");
  assert.equal(who, "Sarah and Tom");
  const reno = factsOf(BRIEFS[1]![0]).values;
  assert.equal(reno.price, 4800000);
  assert.equal(reno.stages, 3);
  assert.equal(reno.warrantyMonths, 24);
  assert.equal(reno.provides, "clear the kitchen and give access");
  // A rate for changes is not the price of the work.
  const changes = factsOf("Kitchen reno, fixed quote 48k, changes at $95/hr").values;
  assert.deepEqual([changes.price, changes.rate, changes.changeRate], [4800000, undefined, 9500]);
  assert.equal(readByRule("Kitchen reno, fixed quote 48k, changes at $95/hr").price!.choice, "quote");
  // Refunds by notice: what holds from a number of days, and what holds inside it.
  assert.deepEqual(factsOf("full refund 90 days out, 50% refund within 30 days, no refunds inside 14 days").values.rungs, [{ before: 90, percent: 100 }, { before: 30 }, { before: 14, percent: 50 }, { before: 0, percent: 0 }]);
  const books = factsOf(BRIEFS[2]![0]).values;
  assert.deepEqual([books.rate, books.unit, books.termMonths, books.renews, books.noticeDays, books.netDays, books.lateFee], [90000, "month", 12, "yes", 30, 15, 2]);
  assert.deepEqual([factsOf(BRIEFS[3]![0]).values.commission, factsOf(BRIEFS[3]![0]).values.conditionDays], [2.5, 10]);
  assert.deepEqual([factsOf(BRIEFS[4]![0]).values.rate, factsOf(BRIEFS[4]![0]).values.unit, factsOf(BRIEFS[4]![0]).values.noticeDays], [2500, "walk", 7]);
  const logo = factsOf(BRIEFS[5]![0]).values;
  assert.deepEqual([logo.price, logo.deposit, logo.deliveryDays], [350000, 50, 28]);
  // "5 days a week" is not a notice period; "2 weeks' notice" is.
  assert.equal(factsOf("Monthly dog walking, 3 or 5 days a week, cancel with 2 weeks' notice").values.noticeDays, 14);
  // A year is not a price, and "for the" alone is not a name.
  // An extra with its own price is not a package's price, and "with …" after a price says what it includes.
  const site = factsOf("Two packages: a simple refresh for 2400 dollars, new homepage and class schedule page, or the full rebuild for 5800 with online booking and a members area. Copywriting is an extra 600 if they want it. 30% deposit when they sign.").values;
  assert.deepEqual([site.count, site.prices, site.names, site.extra, site.extraPrice, site.deposit], [2, [240000, 580000], ["simple refresh", "full rebuild"], "copywriting", 60000, 30]);
  const album = factsOf("Half day 3500, full day 6250, album for $450 extra").values;
  assert.deepEqual([album.prices, album.extra, album.extraPrice], [[350000, 625000], "album", 45000]);
  const plain = factsOf("A deck for the backyard in 2027, about $8,000");
  assert.equal(plain.values.price, 800000);
  assert.equal(plain.who, undefined);
});

test("read by rule, six kinds of agreement each get the blocks a careful reader would pick", () => {
  for (const [brief, want] of BRIEFS) {
    const got = readByRule(brief);
    for (const [family, block] of Object.entries(want)) assert.equal(got[family]!.choice, block, `${family} in "${brief}"`);
  }
});

test("a sketch draws each block, leaving open what the words don't settle", async () => {
  const sketch = await createSketcher().read(BRIEF);
  assert.equal(sketch.read, false, "no decision model here: read by rule");
  assert.equal(sketch.title, "Photography agreement");
  assert.equal(sketch.to, "Sarah and Tom");
  assert.equal(factsOf(BRIEFS[1]![0]).who, "the Parks");
  assert.deepEqual(sketch.sections.map((one) => [one.key, one.block]), [["price", "tiers"], ["extras", "add-ons"], ["pay", "deposit"], ["when", "event-date"], ["cancel", "refund-ladder"]]);
  const price = sketch.sections[0]!;
  assert.equal(price.title, "Packages");
  // The ends of the range are the first and last package; the middle one is left for the person or the model.
  assert.ok(price.look === "offers");
  assert.deepEqual(price.offers.map((one) => one.cents), [250000, undefined, 600000]);
  const ladder = sketch.sections.find((one) => one.key === "cancel")!;
  assert.ok(ladder.look === "ladder");
  assert.deepEqual(ladder.rungs, [{ before: 60 }, { before: 0, percent: 0 }]);
});

test("the decision model picks blocks in one call, then is asked only about the blocks it picked", async () => {
  const asked: { state: string; questions: Record<string, unknown> }[] = [];
  const decide = async (ask: { state: string; questions: Record<string, unknown> }): Promise<Record<string, { choice: string; probability: number }>> => {
    asked.push(ask);
    if (!ask.questions.kind) return { unit: { choice: "hour", probability: 0.9 } };
    const none = Object.fromEntries(FAMILIES.map((family) => [family.key, { choice: family.none.id, probability: 0.97 }]));
    return { ...none, kind: { choice: "events", probability: 1 }, price: { choice: "per-unit", probability: 0.93 }, pay: { choice: /no deposit/.test(ask.state) ? "on-completion" : "deposit", probability: 0.97 } };
  };
  const sketcher = createSketcher({ decide });
  const first = await sketcher.read("DJ for a wedding, $200 for each hour of music, 25% deposit");
  assert.equal(first.read, true);
  assert.deepEqual(Object.keys(asked[0]!.questions), Object.keys(QUESTIONS));
  assert.deepEqual(Object.keys(asked[1]!.questions), ["unit"], "the second round asks only what the picked blocks still need");
  assert.deepEqual(first.sections.map((one) => one.block), ["per-unit", "deposit"]);
  const rate = first.sections[0]!;
  assert.ok(rate.look === "offers");
  assert.deepEqual([rate.offers[0]!.text, rate.offers[0]!.per], ["Hours", "hour"]);
  const changed = await sketcher.read("DJ for a wedding, $200 for each hour of music... actually no deposit");
  assert.equal(changed.sections.find((one) => one.key === "pay")!.block, "on-completion");
  // Nothing left to ask once the words settle it.
  assert.deepEqual(detailQuestions(["per-unit", "term"], { unit: "hour", renews: "yes" }), {});
});

test("a slow or failing decision model falls back to the rules", async () => {
  const said: string[] = [];
  const sketch = await createSketcher({ decide: async () => { throw new Error("timed out"); }, log: (one) => said.push(one) }).read(BRIEF);
  assert.equal(sketch.read, false);
  assert.ok(sketch.sections.length >= 3);
  assert.match(said[0]!, /timed out/);
});

test("seeded onto an empty draft, every brief makes a sound draft with open slots, minus what the person waved away", async () => {
  for (const [brief] of BRIEFS) {
    const sketch = await createSketcher().read(brief);
    const got = applyMoves({ parts: [] }, seedMoves(sketch, ["cancel"]));
    assert.ok("draft" in got, `${brief}: ${JSON.stringify(got)}`);
    const ids = got.draft.parts!.map((part) => (part as { id: string }).id);
    assert.ok(!ids.includes("cancel"));
    const problems = draftShape(got.draft, { date: "2026-12-04" }).problems;
    // Only what nobody has said yet is missing: who it's from, who signs, the currency, and prices still to set.
    assert.deepEqual(problems.filter((one) => !["from", "to", "signers", "currency"].includes(one.at) && !/unitCents|more than 0|total/.test(one.problem)), [], brief);
    assert.match(sketchNote(sketch, ids), /first guess/);
  }
  const reno = applyMoves({ parts: [] }, seedMoves(await createSketcher().read(BRIEFS[1]![0])));
  assert.ok("draft" in reno);
  assert.match(JSON.stringify(reno.draft.parts), /guaranteed for 24 months/);
  // Below the line, nothing is seeded.
  assert.deepEqual(seedMoves(sketchFrom("hi", { kind: { choice: "other", probability: 1 }, price: { choice: "tiers", probability: SHOW - 0.1 } }, true)), []);
});

test("an open slot reads as open, never as a made-up number", () => {
  const ladder = blockById("refund-ladder")!.parts({}, { kind: "other" })[0] as { text: string };
  assert.match(ladder.text, /… days or more before: …% refunded\.\n\nLater than that: …% refunded\./);
  const open = blockById("term")!.parts({ renews: "yes" }, { kind: "other" })[0] as { text: string };
  assert.equal(open.text, "Term: … months from signing, then it renews month to month until either side ends it.");
});

test("once every number is given, a ladder and a term become parts the page works dates out for", async () => {
  assert.deepEqual(blockById("term")!.parts({ termMonths: 12, renews: "yes", noticeDays: 30 }, { kind: "other" }), [{ kind: "term", id: "when", title: "Term", months: 12, renews: true, noticeDays: 30 }]);
  const sketch = await createSketcher().read("Wedding photos for Sarah and Tom, $4,500, full refund 90 days out, 50% refund within 30 days, no refunds inside 14 days... actually 50% from 30 days");
  const got = applyMoves({ parts: [] }, seedMoves({ ...sketch, values: { ...sketch.values, rungs: [{ before: 90, percent: 100 }, { before: 30, percent: 50 }, { before: 0, percent: 0 }] } }));
  assert.ok("draft" in got);
  const ladder = got.draft.parts!.find((part) => (part as { id: string }).id === "cancel") as any;
  assert.equal(ladder.kind, "ladder");
  assert.equal(ladder.from, "when", "it counts back from the shoot date the client gives");
  assert.deepEqual(ladder.rungs.map((rung: any) => [rung.before, rung.percent]), [[90, 100], [30, 50], [0, 0]]);
});

test("plain rules read a no as a no", () => {
  assert.equal(readByRule("three packages, no deposit, paid in full up front").pay!.choice, "upfront");
  assert.equal(readByRule("kitchen reno, 30% deposit").kind!.choice, "renovation");
});

test("the words people use come through: names, stages, balance timing, cancel terms, terms", () => {
  const photo = factsOf("three packages, 2500 for 6 hours, 4000 for full day, 6000 with a second shooter. 30% deposit to hold the date, rest a week before. If they cancel more than 90 days out they get the deposit back, after that it's non refundable.").values;
  assert.deepEqual(photo.names, ["6 hours", "full day", "second shooter"]);
  assert.deepEqual(photo.prices, [250000, 400000, 600000]);
  assert.equal(photo.balanceDays, 7);
  assert.deepEqual(photo.rungs, [{ before: 90, percent: 100 }, { before: 0, percent: 0 }]);
  const reno = factsOf("Fixed price 48,000, paid a third up front, a third at rough-in, a third on completion.").values;
  assert.deepEqual((reno.stageList as { text: string }[]).map((stage) => stage.text), ["Up front", "At rough-in", "On completion"]);
  const steps = blockById("milestones")!.look(reno, { kind: "renovation" });
  assert.deepEqual(steps, { look: "steps", steps: [{ id: "pay-1", text: "Up front", percent: 33 }, { id: "pay-2", text: "At rough-in", percent: 33 }, { id: "pay-3", text: "On completion", rest: true }] });
  assert.equal(factsOf("6 month exclusive listing, 2.5% commission").values.termMonths, 6);
  const web = factsOf("Basic $1,200, Standard $2,000 and Premium $3,500 website packages").values;
  assert.deepEqual([web.names, web.prices], [["Basic", "Standard", "Premium"], [120000, 200000, 350000]]);
  // An extra nobody mentioned stays hidden even when the reading leans to one.
  const sketch = sketchFrom("three packages, 2500, 4000, 6000", { kind: { choice: "photography", probability: 1 }, price: { choice: "tiers", probability: 1 }, extras: { choice: "add-ons", probability: 0.9 } }, true);
  assert.ok(sketch.sections.find((section) => section.key === "extras")!.p < SHOW);
});

test("on a call, only what the draft doesn't have yet is sketched or added from the words", async () => {
  const sketch = await createSketcher().read(BRIEF);
  const keys = sketch.sections.map((one) => one.key);
  assert.ok(keys.includes("price") && keys.includes("pay") && keys.includes("extras"), keys.join());
  // An empty draft: all of it, title and all.
  assert.deepEqual(stillToCome(sketch, { parts: [] }).sections.map((one) => one.key), keys);
  const fresh = movesFrom(sketch, { parts: [] });
  assert.equal(fresh.moves[0]!.op, "set_doc");
  assert.ok(fresh.keys.includes("price"));
  // The agent already priced it with its own ids, and has a payment schedule: those aren't sketched again.
  const begun = { title: "Wedding photography", parts: [
    { kind: "lines", id: "pkgs", items: [{ id: "full", text: "Full day", qty: 1, unitCents: 600000 }] },
    { kind: "schedule", id: "money", steps: [{ id: "all", text: "In full", rest: true }] },
  ] } as const;
  const left = stillToCome(sketch, begun as any).sections.map((one) => one.key);
  assert.ok(!left.includes("price") && !left.includes("pay"), left.join());
  assert.ok(left.includes("extras"), "an optional extra isn't covered by a fixed line");
  const added = movesFrom(sketch, begun as any);
  assert.ok(added.moves.every((move) => move.op === "add_part" || (move.op === "set_doc" && !("title" in (move.fields ?? {})))), "a draft with a title keeps it");
  assert.deepEqual(added.keys, left.filter((key) => sketch.sections.find((one) => one.key === key)!.p >= SHOW));
  const got = applyMoves(begun as any, added.moves);
  assert.ok("draft" in got);
  assert.equal(draftShape(got.draft, { date: "2026-12-04" }).doc.parts.filter((part) => part.kind === "schedule").length, 1);
});

test("said out loud, prices and terms are kept: the work's price, an extra 'for another' amount, and a refund in hours", async () => {
  const said = "Repaint the kitchen, walls and ceiling, $2,400. Optional cabinet painting for another $1,100. 25% deposit up front, rest when done. Cancel up to 48 hours before for a full refund. Later than that, the deposit is kept.";
  const facts = factsOf(said);
  assert.equal(facts.values.price, 240000);
  assert.equal(facts.values.prices, undefined);
  assert.deepEqual([facts.values.extra, facts.values.extraPrice], ["cabinet painting", 110000]);
  assert.deepEqual(facts.values.rungs, [{ before: 2, percent: 100 }, { before: 0, percent: 0 }]);
  assert.equal(facts.who, undefined, "\"for another $1,100\" names no client");

  // As the model read it live: packages for the price, and not sure enough to show them.
  const decide = async (ask: { questions: Record<string, unknown> }) => {
    const picks: Record<string, { choice: string; probability: number }> = { kind: { choice: "trades", probability: 0.9 }, price: { choice: "tiers", probability: 0.75 }, pay: { choice: "deposit", probability: 0.95 }, extras: { choice: "add-ons", probability: 0.95 }, cancel: { choice: "refund-ladder", probability: 0.95 } };
    return Object.fromEntries(Object.keys(ask.questions).filter((key) => picks[key]).map((key) => [key, picks[key]!]));
  };
  const sketch = await createSketcher({ decide }).read(said);
  const { moves, keys } = movesFrom(sketch, { parts: [] });
  assert.ok(keys.includes("price"), `price was left out: ${keys.join(", ")}`);
  const got = applyMoves({ parts: [] }, moves);
  assert.ok(!("problems" in got));
  const items = (got.draft.parts as { kind: string; items?: { text: string; unitCents: number; kind?: string }[] }[]).flatMap((part) => part.items ?? []);
  assert.ok(items.some((item) => item.unitCents === 240000 && item.kind !== "optional"), JSON.stringify(items));
  assert.ok(items.some((item) => item.unitCents === 110000 && item.kind === "optional"), JSON.stringify(items));
  assert.doesNotMatch(JSON.stringify(got.draft.parts), /…/);
});

test("property: a spoken refund cutoff is kept exactly or left open and named, never rounded", async () => {
  const units: [string, number][] = [];
  for (let h = 1; h <= 240; h++) units.push([`${h} hours`, h / 24]);
  for (const m of [15, 30, 45, 90, 1440, 2880]) units.push([`${m} minutes`, m / 1440]);
  for (const d of [1, 2, 7, 14, 30, 90]) units.push([`${d} days`, d]);
  for (const d of ["1.5", "2.5", "0.5"]) units.push([`${d} days`, Number(d)]);
  for (const w of [1, 2, 3]) units.push([`${w} weeks`, w * 7]);
  const phrasings = [
    (x: string) => `Full refund if they cancel at least ${x} before.`,
    (x: string) => `Cancel up to ${x} before for a full refund. Later than that, the deposit is kept.`,
    (x: string) => `Cancel ${x} ahead and get a full refund.`,
    (x: string) => `No refunds within ${x}.`,
    (x: string) => `If they cancel more than ${x} out they get the deposit back.`,
    (x: string) => `Less than ${x} before is non-refundable.`,
  ];
  // A decision model that would happily round, asked about the ladder's numbers.
  const rounding = async (ask: { questions: Record<string, unknown> }) =>
    Object.fromEntries(Object.keys(ask.questions).map((key) => [key, key === "cancel" ? { choice: "refund-ladder", probability: 0.95 } : key === "rungs" ? { choice: JSON.stringify([{ before: 2, percent: 100 }]), probability: 0.9 } : { choice: "unspecified", probability: 0.9 }]));
  let checked = 0;
  for (const [said, days] of units) {
    const whole = Number.isInteger(days);
    for (const phrase of phrasings) {
      const words = `Deck repair, $3,000. ${phrase(said)}`;
      const facts = factsOf(words);
      const rungs = (facts.values.rungs as { before?: number }[] | undefined) ?? [];
      const edges = rungs.map((rung) => rung.before).filter((before) => before !== 0);
      if (whole) {
        assert.deepEqual(edges, [days], `"${words}" should keep ${days} days, got ${JSON.stringify(rungs)}`);
        assert.equal(facts.exact, undefined, words);
      } else {
        assert.deepEqual(rungs, [], `"${words}" must not round ${said}: ${JSON.stringify(rungs)}`);
        assert.ok(facts.exact?.includes(said), `"${words}" must name ${said} as kept open, got ${JSON.stringify(facts.exact)}`);
        // Nor through the sketch, even when a decision model offers a rounded ladder.
        const sketch = await createSketcher({ decide: rounding }).read(words);
        assert.deepEqual(sketch.exact, facts.exact);
        assert.equal(sketch.values.rungs, undefined, `the model's rounded ladder was used for "${words}"`);
        const { moves } = movesFrom(sketch, { parts: [] });
        const parts = JSON.stringify(moves);
        assert.doesNotMatch(parts, /\b\d+ days? or more before/, `"${words}" drew a day count: ${parts}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 1000);
});

test("a fee kept on cancelling is not a package, a second priced extra is an extra, and 'deposit back minus a fee' is never a full refund", () => {
  const said =
    "Eight hours of coverage is 3,800, or they can do the six-hour package for 3,100. Second shooter is another 650. A printed album is 900 if they want it. 30% deposit to hold the date. If they cancel more than 90 days out they get the deposit back minus a $250 booking fee, inside 90 days the deposit's kept. Plus GST.";
  const facts = factsOf(said);
  assert.deepEqual(facts.values.prices, [380000, 310000], "the $250 fee and the $900 album are not packages");
  assert.deepEqual(facts.values.names, ["Eight hours of coverage", "six-hour package"]);
  assert.deepEqual(facts.values.extras, [{ text: "second shooter", cents: 65000 }, { text: "printed album", cents: 90000 }]);
  assert.equal(facts.values.rungs, undefined, "no ladder that says a full refund");
  assert.deepEqual(facts.exact, ["the deposit back minus a $250 booking fee"]);
  assert.equal(facts.values.taxSaid, "GST");
  const parts = blockById("add-ons")!.parts(facts.values, { kind: "photography" });
  assert.deepEqual((parts[0] as { items: { text: string; unitCents: number; kind: string }[] }).items.map((item) => [item.text, item.unitCents, item.kind]), [["Second shooter", 65000, "optional"], ["Printed album", 90000, "optional"]]);
  // Without a fee, the deposit-kept wording still closes the ladder.
  assert.deepEqual(factsOf("If they cancel more than 30 days out they get the deposit back, inside 30 days the deposit's kept.").values.rungs, [{ before: 30, percent: 100 }, { before: 0, percent: 0 }]);
});

test("a self-correction keeps the later number, and disagreeing numbers with no correction stay open", async () => {
  assert.equal(factsOf("30% down, no wait, half down").values.deposit, 50);
  assert.equal(factsOf("Wedding photos, $4,000, 30% down, no wait, half down").values.deposit, 50);
  assert.equal(factsOf("30% deposit, actually 50%").values.deposit, 50);
  assert.equal(factsOf("half down, no wait, 30% down").values.deposit, 30);
  assert.equal(factsOf("30% down, wait, half down").values.deposit, 50);
  assert.equal(factsOf("30% down, I mean half down").values.deposit, 50);
  assert.equal(factsOf("30% down, sorry, half").values.deposit, 50);
  assert.equal(factsOf("half down, actually 25%").values.deposit, 25);
  assert.equal(factsOf("30% down and 50% on completion").values.deposit, 30);
  const clash = factsOf("30% down and 50% down");
  assert.equal(clash.values.deposit, undefined);
  assert.ok(clash.conflicts?.some((one) => one.startsWith("deposit")), JSON.stringify(clash.conflicts));
  assert.equal(factsOf("Kitchen reno, $3,000, no wait, $4,000").values.price, 400000);
  assert.equal(factsOf("Kitchen reno, $3,000, no wait, $4,000").values.prices, undefined);
  assert.equal(factsOf("Cancel with 14 days notice, no wait, 30 days notice").values.noticeDays, 30);

  // Only the number they took back goes. "Actually", "sorry" and "wait" are also just how people talk.
  assert.deepEqual(factsOf("Wedding photography for Sarah, $4,000. They actually want two albums at $250 each.").values.prices, [400000, 25000]);
  assert.deepEqual(factsOf("Wedding photos, $4,000, 30% down. Sorry, I forgot: travel is $300.").values.prices, [400000, 30000]);
  assert.deepEqual(factsOf("Three packages: $2,500 for 6 hours, $4,000 for full day, actually $6,000 with a second shooter.").values.prices, [250000, 400000, 600000]);
  assert.deepEqual(factsOf("$2,500 for 6 hours, $4,000 for full day, no wait, $4,500 for full day").values.prices, [250000, 450000]);
  assert.equal(factsOf("Wedding, $4,000. Make it $250 per extra album.").values.price, 400000);
  assert.equal(factsOf("House cleaning, $200 a visit, no wait, $250 a visit").values.rate, 25000);
  const fence = factsOf("Fence, $5,000, half down, 30 days notice. Actually make that 40% down.");
  assert.deepEqual([fence.values.price, fence.values.deposit, fence.values.noticeDays], [500000, 40, 30]);
  assert.deepEqual(fence.corrected, ["40%, not half"]);
  // A notice to reschedule is not a second notice to cancel, and changing the notice leaves the refund steps alone.
  assert.equal(factsOf("Cancel with 14 days notice. Reschedule with 7 days notice.").values.noticeDays, 14);
  assert.equal((factsOf("Full refund 60 days out, 50% back 30 days out. Actually make the notice 14 days.").values.rungs as unknown[]).length, 3);

  const sketch = await createSketcher().read("Wedding photos, $4,000, 30% down, no wait, half down");
  assert.equal(sketch.values.deposit, 50);
  const got = applyMoves({ parts: [] }, seedMoves(sketch));
  assert.ok("draft" in got);
  const pay = got.draft.parts!.find((part) => (part as { id: string }).id === "pay") as { steps: { percent?: number }[] };
  assert.equal(pay.steps[0]!.percent, 5000);

  const { notYetIn } = await import("../src/sketch.ts");
  const held = { parts: [{ kind: "schedule", id: "pay", steps: [{ id: "d", text: "Deposit", percent: 5000 }, { id: "r", text: "Balance", rest: true }] }] };
  assert.deepEqual(notYetIn("30% down, no wait, half down", held as never), []);
});

test("contradictory refund terms are flagged and left open, never silently dropped", async () => {
  const both = factsOf("Full refund if they cancel at least 14 days before. No refunds.");
  assert.equal(both.values.rungs, undefined);
  assert.ok(both.conflicts?.some((one) => /refunds/.test(one) && /no refunds/i.test(one)), JSON.stringify(both.conflicts));

  const sameDay = factsOf("full refund 30 days before, 50% refund 30 days before");
  assert.equal(sameDay.values.rungs, undefined);
  assert.ok(sameDay.conflicts?.some((one) => /refunds at 30 days/.test(one)), JSON.stringify(sameDay.conflicts));

  const blanket = factsOf("Cancel with a full refund. The deposit is non-refundable.");
  assert.equal(blanket.values.rungs, undefined);
  assert.ok(blanket.conflicts?.some((one) => /refunds/.test(one)), JSON.stringify(blanket.conflicts));

  // A correction is not a contradiction: the later refund words win.
  assert.deepEqual(factsOf("no refunds, actually full refund 30 days out").values.rungs, [{ before: 30, percent: 100 }, { before: 0 }]);
  assert.equal(factsOf("no refunds, actually full refund 30 days out").conflicts, undefined);
  // A ladder that names both a refund window and a later no-refund step is not a contradiction.
  assert.deepEqual(factsOf("full refund 90 days out, no refunds inside 14 days").values.rungs, [{ before: 90, percent: 100 }, { before: 14 }, { before: 0, percent: 0 }]);
  assert.equal(factsOf("full refund 90 days out, no refunds inside 14 days").conflicts, undefined);
  assert.deepEqual(factsOf("If they cancel more than 90 days out they get the deposit back, after that it's non refundable.").values.rungs, [{ before: 90, percent: 100 }, { before: 0, percent: 0 }]);

  const sketch = await createSketcher().read("Deck repair, $3,000. Full refund if they cancel at least 14 days before. No refunds.");
  assert.equal(sketch.values.rungs, undefined);
  assert.ok(sketch.conflicts?.length);
  assert.equal(sketch.sections.find((one) => one.key === "cancel")!.block, "refund-ladder");
  const got = applyMoves({ parts: [] }, seedMoves(sketch));
  assert.ok("draft" in got);
  const cancel = JSON.stringify(got.draft.parts);
  assert.match(cancel, /… days or more before/);
  assert.doesNotMatch(cancel, /14 days or more before: a full refund/);
  assert.doesNotMatch(cancel, /not refunded if you cancel/);
});

test("what they said with a number or a date that the draft doesn't hold is said back", async () => {
  const { notYetIn } = await import("../src/sketch.ts");
  const said = "It's June 14th next year at the Glenbow. Eight hours of coverage is 3,800. Second shooter is another 650. 30% deposit, the rest due two weeks before. Galleries delivered within 6 weeks. Plus GST.";
  const draft = { parts: [
    { kind: "lines", id: "price", items: [{ id: "a", text: "Eight hours of coverage", qty: 1, unitCents: 380000 }, { id: "b", text: "Second shooter", qty: 1, unitCents: 65000, kind: "optional" }] },
    { kind: "schedule", id: "pay", steps: [{ id: "d", text: "Deposit", percent: 3000, due: { afterSigning: 0 } }, { id: "r", text: "Balance", rest: true, due: { field: "when", days: -14 } }] },
  ] };
  assert.deepEqual(notYetIn(said, draft as never), ["It's June 14th next year at the Glenbow", "Galleries delivered within 6 weeks"]);
  // Once the draft holds them, nothing is said back.
  const held = { parts: [...draft.parts, { kind: "text", id: "t", text: "Wedding: 14 June 2027 at the Glenbow. Galleries are delivered within 6 weeks." }] };
  assert.deepEqual(notYetIn(said, held as never), []);
});

test("a monthly retainer keeps the term and each extra's own price", async () => {
  for (const words of [
    "Six-month social media retainer at $850/month, optional $300 photo shoot add-on, extra posts at $60 each.",
    "Social media retainer for six months at $850 a month, $300 optional add-on, $60 per extra post.",
    "Social media retainer for 6 months at $850 monthly, optional photos for $300, $60 extra posts.",
  ]) {
    const sketch = await createSketcher().read(words + " Renews automatically unless either side gives 30 days’ notice.");
    assert.equal(sketch.to, undefined);
    const parts = seedMoves(sketch).flatMap(move => move.op === "add_part" ? [move.part as any] : []);
    assert.deepEqual(parts.find(p => p.kind === "term"), { kind: "term", id: "when", title: "Term", months: 6, renews: true, noticeDays: 30 });
    const lines = parts.flatMap(p => p.items ?? []);
    assert.deepEqual(lines.map(l => [l.qty, l.unitCents, l.kind]), [[6, 85000, undefined], [1, 30000, "optional"], [1, 6000, "optional"]], words);
    assert.equal(parts.filter(p => p.kind === "text" && p.id === "cancel").length, 0);
  }
  const unknown = await createSketcher().read("A six-month retainer at $850 per month with optional extra posts.");
  assert.doesNotMatch(JSON.stringify(seedMoves(unknown)), /"unitCents":0/);
  const fixed = await createSketcher().read("A six-month retainer at $850 per month. Does not renew.");
  assert.doesNotMatch(JSON.stringify(seedMoves(fixed)), /"renews":true/);
});

test("a minimum and then month to month becomes one term, paid monthly", async () => {
  const parts = async (words: string) => seedMoves(await createSketcher().read(words)).flatMap(move => move.op === "add_part" ? [move.part as any] : []);
  for (const words of [
    "Social media retainer for Nia, $850 a month, six month minimum then month to month, 30 days notice",
    "Social media for $850/month on a 6 month contract, then monthly. Cancel with 30 days notice.",
    "Social media at $850 a month, minimum of six months, month-to-month after that with 30 days' notice",
  ]) {
    const made = await parts(words);
    assert.deepEqual(made.find(p => p.kind === "term"), { kind: "term", id: "when", title: "Term", months: 6, renews: true, renewMonths: 1, noticeDays: 30 }, words);
    assert.deepEqual(made.find(p => p.kind === "schedule").steps, [{ id: "pay-monthly", text: "Monthly payment", every: "month" }], words);
    assert.deepEqual(check({ yesdoc: 1, id: "r", title: "Retainer", from: { name: "A" }, to: { name: "B" }, date: "2026-12-04", currency: "CAD", signers: [{ id: "s", name: "S", email: "s@example.com" }], parts: made }), [], words);
  }
  const rolling = await parts("Website care $500 per month, month-to-month, 30 days notice");
  assert.deepEqual(rolling.find(p => p.kind === "term"), { kind: "term", id: "when", title: "Term", months: 1, renews: true, noticeDays: 30 });
  // The words already say how it is paid.
  assert.ok(!(await parts("Bookkeeping, $900 a month, 12 month term that renews, invoices net 15")).some(p => p.kind === "schedule"));
});

test("a monthly rate does not override different billing instructions", async () => {
  const read = (billing: string) => createSketcher().read(`Six-month bookkeeping retainer at $850 a month, ${billing}.`);
  for (const billing of [
    "billed quarterly", "paid every two months", "two payments", "paid at the end of each month",
    "billed on the 15th", "first payment due January 15", "monthly billing, first month due 20 days after signing",
    "invoiced quarterly", "paid in advance every three months", "monthly payments in arrears",
    "no monthly payments", "pay half now and half on completion",
  ]) {
    const sketch = await read(billing);
    for (const moves of [seedMoves(sketch), movesFrom(sketch, {}).moves]) {
      const parts = moves.flatMap(move => move.op === "add_part" ? [move.part] : []);
      assert.deepEqual(parts.map(p => p.kind), ["lines", "term"], billing);
      const price = parts.find(p => p.kind === "lines");
      assert.ok(price?.kind === "lines");
      assert.deepEqual(price.items.map(item => [item.qty, item.unitCents]), [[6, 85000]], billing);
    }
    assert.match(sketchNote(sketch, ["price", "when"]), /Confirm the payment dates/, billing);
  }
  const words = "Six-month bookkeeping retainer at $850 a month, billed quarterly.";
  const guess = sketchFrom(words, { ...readByRule(words), pay: { choice: "upfront", probability: 1 } }, true);
  assert.ok(!movesFrom(guess, {}).keys.includes("pay"), "a model's choice cannot override the billing instruction");
  for (const billing of ["paid monthly", "paid each month", "monthly payments", "billed monthly", "includes quarterly reviews"]) {
    const sketch = await read(billing);
    assert.ok(movesFrom(sketch, {}).keys.includes("pay"), billing);
    assert.doesNotMatch(sketchNote(sketch, []), /Confirm the payment dates/);
  }
  for (const billing of ["invoices net 15", "paid up front", "a 20% deposit", "on completion"]) {
    const sketch = await read(billing);
    assert.ok(sketch.sections.some(s => s.key === "pay"), billing);
    assert.doesNotMatch(sketchNote(sketch, []), /Confirm the payment dates/);
  }
});

test("the monthly plan survives in chat only where it fits the draft", async () => {
  const said = "Six-month website retainer at $850/month. Then month to month with 30 days’ notice.";
  const sketch = await createSketcher().read(said);
  const fresh = movesFrom(sketch, { parts: [] });
  assert.ok(fresh.keys.includes("pay"));
  assert.deepEqual(fresh.moves, seedMoves(sketch));
  const built = applyMoves({ parts: [] }, fresh.moves);
  assert.ok("draft" in built);
  assert.deepEqual(movesFrom(sketch, built.draft).moves, []);
  const hasPlan = (moves: typeof fresh.moves) =>
    moves.some(move => move.op === "add_part" && move.part.kind === "schedule");
  assert.ok(hasPlan(fresh.moves));
  assert.ok(!hasPlan(seedMoves(sketch, ["pay"])));
  for (const part of [
    { kind: "text", id: "pay", text: "Invoiced separately." },
    { kind: "schedule", id: "billing", steps: [{ id: "balance", text: "All on signing", rest: true }] },
  ]) {
    const existing = movesFrom(sketch, { parts: [part] });
    assert.ok(!hasPlan(existing.moves));
    assert.ok(existing.keys.includes("price") && existing.keys.includes("when"));
  }
  const net = await createSketcher().read(said + " Invoices net 15.");
  assert.ok(!hasPlan(movesFrom(net, { parts: [] }).moves));
});

test("work said piece by piece becomes a line for each, and a stated tax rate is set", async () => {
  const built = async (words: string) => {
    const { moves } = movesFrom(await createSketcher().read(words), { parts: [] } as unknown as DraftInput);
    const got = applyMoves({ parts: [] } as unknown as DraftInput, moves);
    assert.ok("draft" in got);
    const lines = (got.draft.parts as any[]).filter((part) => part.kind === "lines").flatMap((part) => part.items);
    return { draft: got.draft, lines: lines.map((one: any) => [one.qty, one.text, one.unitCents]) };
  };
  const logo = "Logo design $1,500 plus three social templates at $120 each, half up front, balance on delivery";
  const first = await built(logo);
  assert.deepEqual(first.lines, [[1, "Logo design", 150000], [3, "Social templates", 12000]]);
  assert.deepEqual(notYetIn(logo, first.draft), []);
  assert.deepEqual((await built("Kitchen and bath tile $2,000, demo $500")).lines, [[1, "Kitchen and bath tile", 200000], [1, "Demo", 50000]]);
  for (const [amount, cents] of [["$0.01", 1], ["$4.5", 450], ["$5", 500], ["$9.99", 999], ["$10", 1000]] as const) {
    const words = `Labour $1,000, paint ${amount}, 5% GST`;
    const { draft, lines } = await built(words);
    assert.deepEqual(lines, [[1, "Labour", 100000], [1, "Paint", cents]], words);
    assert.deepEqual(notYetIn(words, draft), []);
  }
  const taxed = await built("$1,200 for labour and $300 for materials, 14.975% tax");
  assert.deepEqual([taxed.lines, taxed.draft.tax], [[[1, "Labour", 120000], [1, "Materials", 30000]], { label: "Tax", bps: 1497, bpsHundredths: 50 }]);
  assert.deepEqual(notYetIn("14.975% tax", taxed.draft), []);
  assert.equal((await built("Report $600, visit $150. 5% GST included")).draft.tax, undefined);
  // A choice, a deposit or words without a price might not be pieces of the work: none are added up on a guess.
  for (const words of ["Basic $1,200, standard $2,000 and premium $3,500", "Paint $900 or stain $1,100", "Fence for $3,200 and a $500 deposit", "Deck in cedar, $3,200, gate $350"]) {
    const { lines, draft } = await built(words);
    assert.deepEqual(lines, [[1, "The work", 0]], words);
    assert.ok(notYetIn(words, draft).length, words);
  }
});

test("the job's name before its priced pieces heads the list, and work still to price is never read as a name", async () => {
  const priced = async (words: string) => {
    const { moves } = movesFrom(await createSketcher().read(words), { parts: [] } as unknown as DraftInput);
    const got = applyMoves({ parts: [] } as unknown as DraftInput, moves);
    assert.ok("draft" in got);
    const part = (got.draft.parts as any[]).find((one) => one.id === "price");
    return { draft: got.draft, title: part.title, lines: part.items.map((one: any) => [one.text, one.unitCents]) };
  };
  const pieces = [["Walls", 320000], ["Trim", 90000]];
  for (const [words, title] of [
    ["Kitchen repaint, walls $3,200, trim $900, 30% deposit", "Kitchen repaint"],
    ["A kitchen repaint: walls $3,200, trim $900", "Kitchen repaint"],
    ["Quote for a kitchen repaint, walls $3,200 and trim $900", "Kitchen repaint"],
    ["Kitchen: walls $3,200, trim $900", "Kitchen"],
    ["Price: walls $3,200, trim $900", "Price"],
    ["walls $3,200, trim $900", "Price"],
  ] as const) {
    const { draft, title: got, lines } = await priced(words);
    assert.deepEqual([got, lines], [title, pieces], words);
    assert.deepEqual(notYetIn(words, draft), [], words);
  }
  // These could be work with no price yet, or not work at all, so no total is made without them.
  for (const words of ["Deck, stairs $900, railing $400", "Wedding photography, album $900, prints $200", "No kitchen repaint, walls $3,200, trim $900",
    "Kitchen repaint, ceiling, walls $3,200, trim $900", "Walls $3,200, kitchen repaint, trim $900"]) {
    const { draft, lines } = await priced(words);
    assert.deepEqual(lines, [["The work", 0]], words);
    assert.ok(notYetIn(words, draft).length, words);
  }
});

test("restricted, included, multiple and malformed tax rates never become whole-quote charges", async () => {
  const cases = [
    "no 5% GST", "do not add 5% GST", "don't charge 5% GST", "without 5% GST",
    "5% GST on labour only", "5% GST on paint", "5% GST already in the price", "5% GST included",
    "add 5% GST to labour only", "5% GST except on paint", "5% GST and 6% PST",
    "105% GST", "0.12345% tax", "5% GST?", "5% GST if applicable",
  ];
  for (const phrase of cases) {
    const words = "Labour $1,000, paint $200, " + phrase;
    const input = { parts: [] };
    const sketch = await createSketcher().read(words);
    const got = applyMoves(input, movesFrom(sketch, input).moves);
    assert.ok("draft" in got);
    assert.equal(got.draft.tax, undefined, phrase);
    assert.ok(sketch.values.taxReview || sketch.values.taxOff, phrase);
    assert.deepEqual(draftShape(got.draft, { date: "2026-12-01" }).doc.parts.flatMap(p =>
      p.kind === "lines" ? p.items.map(i => i.unitCents) : []), [100000, 20000], phrase);
  }
  for (const words of ["Bookkeeping for Sam: GST filing and personal tax return, $450", "GST/PST filing for $300", "Tax prep and tax planning, $900"])
    assert.equal(factsOf(words).values.taxReview, undefined, words);
  assert.equal(factsOf("Tax prep for Lee $300, plus GST").values.taxSaid, "GST");
  assert.equal(factsOf("Tax return for Lee $300 plus 5% GST").values.taxRate, 5);
  assert.ok(factsOf("Tax return for Lee $300 plus 5% GST and 6% PST").values.taxReview);
  assert.equal(factsOf("Labour $1,000 plus 5% GST, paint $200").values.taxRate, undefined);
  assert.equal(factsOf("Draft a proposal $400 plus 5% GST").values.taxRate, 5);
  assert.equal(factsOf("Labour $1,000, paint $200. Add 5% GST on the total.").values.taxRate, 5);
});
