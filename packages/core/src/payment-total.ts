// The payments and the total have to agree. Payments that ask for more than
// the total would leave the signed terms saying one thing and what is owed
// another, so they are refused. Payments that come to less may be meant (only
// the deposit is listed, say), so those are pointed out and allowed.
//
// The total can move with the client's choices. A document is refused only
// when no choice could make the payments fit. If some choices don't fit, the
// sender is told, and signing with those choices is refused.

import { money, sharesOf, type Answers, type Doc, type Item, type Problem, type SchedulePart, type When } from "@yesdoc/schema";

import { PickError } from "./model.ts";
import type { StepPayment } from "./obligations.ts";
import { previewDoc, type FrozenDoc, type ShownDoc } from "./parts.ts";
import { receivedOnSteps } from "./payment-schedule.ts";

type Sum = { asked: number; total: number; over: boolean; under: boolean };

const paysAt = (part: SchedulePart) => part.steps.some((step) => step.cents !== undefined || step.percent !== undefined || step.rest || step.every);

/** What the payments shown come to beside the total, or nothing when there is
 * no total or no payment. `only` keeps some of the schedules. After a price
 * cut, a deposit already paid can be more than the new total. The difference
 * is owed back, not asked for, so only the steps with no money on them are
 * held against what is left to pay. */
function sumOf(shown: ShownDoc | FrozenDoc, payments: readonly StepPayment[], only?: ReadonlySet<string>): Sum | undefined {
  if (!shown.parts.some((part) => part.kind === "lines")) return undefined;
  const steps = shown.parts.flatMap((part) => (part.kind === "schedule" && (only ? only.has(part.id) : !("hidden" in part && part.hidden)) ? part.steps : []))
    .filter((step) => step.cents !== undefined);
  if (!steps.length) return undefined;
  const months = shown.parts.find((part) => part.kind === "term")?.term.months ?? 1;
  let once = 0;
  let asked = 0;
  let unpaid = 0;
  // Each share is rounded to a cent on its own, and so is each month's tax.
  let odd = 0;
  for (const step of steps) {
    const cents = step.cents! * (step.every ? months : 1);
    const paid = payments.some((one) => one.step === step.id || (step.every && one.step.startsWith(`${step.id}.`)));
    asked += cents;
    // What is paid up front comes off the monthly payments, as a negative row.
    if (!step.every && cents > 0) once += cents;
    if (!paid) unpaid += cents;
    odd += step.every ? months : step.percent !== undefined ? 1 : 0;
  }
  const total = shown.totalCents;
  asked = Math.max(asked, once);
  return {
    asked, total,
    over: asked > total + odd && (!payments.length || unpaid > Math.max(0, total - receivedOnSteps(payments)) + odd),
    under: asked < total - odd,
  };
}

/** The answers that make the total as large or as small as it can be. */
function extreme(doc: Doc, most: boolean): Answers {
  const answers = { on: {} as Record<string, boolean>, group: {} as Record<string, string>, qty: {} as Record<string, number> };
  const groups = new Map<string, { id: string; cents: number }>();
  const lines = doc.parts.flatMap((part): Item[] => (part.kind === "lines" ? part.items : []));
  for (const item of lines) {
    const qty = item.qtyRange ? (item.unitCents > 0 === most ? item.qtyRange.max : item.qtyRange.min) : item.qty;
    if (item.qtyRange) answers.qty[item.id] = qty;
    const cents = qty * item.unitCents;
    if (item.kind === "optional") answers.on[item.id] = most ? cents > 0 : cents < 0;
    if (item.kind === "choice" && item.group) {
      const best = groups.get(item.group);
      if (!best || (most ? cents > best.cents : cents < best.cents)) groups.set(item.group, { id: item.id, cents });
    }
  }
  for (const [group, { id }] of groups) answers.group[group] = id;
  return answers;
}

/** The same answers, with what a part's "when" needs. */
function holding(doc: Doc, answers: Answers, when: When | undefined): Answers {
  if (!when) return answers;
  if ("line" in when) {
    const item = doc.parts.flatMap((part) => (part.kind === "lines" ? part.items : [])).find((one) => one.id === when.line);
    if (item?.kind === "optional") return { ...answers, on: { ...answers.on, [item.id]: true } };
    if (item?.kind === "choice" && item.group) return { ...answers, group: { ...answers.group, [item.group]: item.id } };
    return answers;
  }
  const question = doc.parts.find((part) => part.id === when.choice);
  return holding(doc, { ...answers, choice: { ...answers.choice, [when.choice]: when.is } }, question && "when" in question ? question.when : undefined);
}

const FIX = `Change the payments so they come to the total. "rest": true on the last payment makes it whatever is left.`;

/** Holds the payments of a document that already passed `check` against its
 * total. A problem means they can't fit, whatever the client picks. A warning
 * is for the sender to read, and may be what they meant. */
export function checkPayments(doc: Doc, payments: readonly StepPayment[] = []): { problems: Problem[]; warnings: Problem[] } {
  const problems: Problem[] = [];
  const warnings: Problem[] = [];
  const cash = (cents: number) => money(cents, doc.currency);
  const schedules = doc.parts.flatMap((part, i) => (part.kind === "schedule" && paysAt(part) ? [{ part, at: `parts[${i}].steps` }] : []));
  if (!schedules.length) return { problems, warnings };
  const always = schedules.filter(({ part }) => !part.when);
  const sometimes = schedules.filter(({ part }) => part.when);
  // Each set of schedules a client can be shown together: a schedule with a "when" joins the ones that are always there.
  const sets = [...(always.length ? [{ set: always, when: undefined }] : []), ...sometimes.map((one) => ({ set: [...always, one], when: one.part.when }))];
  const most = extreme(doc, true);
  const least = extreme(doc, false);
  const moves = previewDoc(doc, most).shown.totalCents !== previewDoc(doc, least).shown.totalCents;
  for (const { set, when } of sets) {
    const at = set.at(-1)!.at;
    const only = new Set(set.map(({ part }) => part.id));
    // Six payments of 16.67% are written as 100.02% and mean the whole total.
    const percent = set.reduce((sum, { part }) => sum + (sharesOf(part)?.even.size === part.steps.filter((step) => step.percent !== undefined || step.rest).length ? 10000 : part.steps.reduce((all, step) => all + (step.percent ?? 0), 0)), 0);
    if (percent > 10000) {
      problems.push({ at, problem: `The payments add up to ${+(percent / 100).toFixed(2)}% of the total. ${FIX}` });
      break;
    }
    const top = sumOf(previewDoc(doc, holding(doc, most, when), 1, payments).shown, payments, only);
    if (top?.over) {
      problems.push({ at, problem: `The payments add up to ${cash(top.asked)}, more than ${moves ? "the most this can come to," : "the total of"} ${cash(top.total)}. ${FIX}` });
      break;
    }
    const low = moves && !warnings.length ? sumOf(previewDoc(doc, holding(doc, least, when), 1, payments).shown, payments, only) : undefined;
    if (low?.over)
      warnings.push({ at, problem: `With the lowest choices the total is ${cash(low.total)}, but the payments add up to ${cash(low.asked)}. A client can't sign with choices that come to less than the payments. Use percents, or a smaller set amount.` });
  }
  if (problems.length) return { problems, warnings: [] };

  // Short of the total, as it starts or with everything picked. Without an
  // answer the client still has to give, neither is known yet.
  const questions = doc.parts.filter((part) => part.kind === "choice" && !part.picked).map((part) => part.id);
  if (sometimes.some(({ part }) => part.when && "choice" in part.when && questions.includes(part.when.choice))) return { problems, warnings };
  const start = previewDoc(doc, {}, 1, payments);
  const cases = [...(start.todo.some((one) => one.at.startsWith("group.")) ? [] : [{ shown: start.shown, says: moves ? "total as it starts" : "total" }]), { shown: previewDoc(doc, most, 1, payments).shown, says: moves ? "total with everything picked" : "total" }];
  for (const { shown, says } of cases) {
    const sum = sumOf(shown, payments);
    if (!sum?.under) continue;
    warnings.push({ at: schedules.at(-1)!.at, problem: `The payments add up to ${cash(sum.asked)} of the ${cash(sum.total)} ${says}. No payment covers the other ${cash(sum.total - sum.asked)}. If that isn't meant, add a payment with "rest": true.` });
    break;
  }
  return { problems, warnings };
}

/** Refuses to freeze a version whose payments ask for more than its total. */
export function paymentsFit(frozen: FrozenDoc, payments: readonly StepPayment[]): void {
  const sum = sumOf(frozen, payments);
  if (sum?.over)
    throw new PickError(`The payments listed add up to ${money(sum.asked, frozen.currency)}, but with these choices the total is ${money(sum.total, frozen.currency)}. Ask the sender to fix the payments${frozen.parts.some((part) => part.kind === "lines" && part.left.length) ? ", or choose different options" : ""}.`);
}
