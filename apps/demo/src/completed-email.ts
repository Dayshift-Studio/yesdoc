/**
 * The email both sides get when an agreement is signed by everyone. Not a notice with a
 * button: the agreement itself, as it was signed. What it comes to and who signed when,
 * what each side agreed to in plain lines, and what happens next. The sealed PDF rides
 * along, and the button opens the living page, which keeps going after this email.
 * Everything here is worked out from the signed version: no model writes a word of it.
 */
import { unitWord } from "@yesdoc/schema";
import { methodSays, money, settledStatus, type FrozenDoc, type Obligation, type Obligations, type StepPayment } from "@yesdoc/core";

import { amountWithCurrency } from "./amount.ts";
import { retainerSnapshot } from "./retainer.ts";
import type { Letter } from "./email.ts";
import { inList } from "./html.ts";
import { isPersonalPdf } from "./local-pdf.ts";

export type Signature = { name: string; at: string };

export type CompletedInput = {
  frozen: FrozenDoc;
  /** Where the agreement's days are counted: a signature in the evening belongs to that evening's date. */
  timeZone?: string;
  /** Who this copy goes to, and which side they are on. */
  person: { name: string; email: string };
  side: "signer" | "sender" | "copy";
  /** Each signature on the version, as typed. */
  signedBy: Signature[];
  /** Where the signed schedule stands now. */
  due?: Obligations;
  /** Net credit on the job, including money held in trust. */
  creditedCents?: number;
  /** The agreement's link, and the page that checks a sealed PDF. */
  link: string;
  check: string;
  /** Who a reply reaches, when replies go to the other side. */
  repliesReach?: string;
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, max = 160) => {
  const flat = oneLine(text);
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
};
/** "Dec 8, 2026": the day only, in UTC unless a time zone is given. */
export const dayOf = (iso: string, timeZone = "UTC") => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso.slice(0, 10) : date.toLocaleDateString("en-US", { timeZone, day: "numeric", month: "short", year: "numeric" });
};

/** A step of the schedule in a few words: "Deposit, $1,455.00, due Dec 15, 2026". */
export function stepLine(step: Obligation, currency: string, amount: (cents: number, currency: string) => string = money): string {
  const what = `${step.text}${step.cents !== undefined ? `, ${amount(step.leftCents ?? step.cents, currency)}` : ""}`;
  const day = step.date ? dayOf(`${step.date}T00:00:00Z`) : undefined;
  switch (step.status) {
    case "paid":
      return `${step.text}, ${money(step.cents ?? 0, currency)}: paid`;
    case "refunded":
      return `${step.text}: ${money(step.refundedCents ?? 0, currency)} refunded`;
    case "stopped":
      return `${step.text}: no longer due`;
    case "done":
      return `${step.text}: done`;
    case "overdue":
      return `${what}, was due ${day}`;
    case "today":
      return day ? `${what}, due ${day}` : `${what}, due today`;
    case "upcoming":
      return step.cents !== undefined ? `${what}, due ${day}` : `${what}: ${day}`;
    case "open":
      return `${what}${step.due ? `, ${step.due.charAt(0).toLowerCase()}${step.due.slice(1)}` : ""}`;
  }
}

/** Send only the public receipt fields. Keep any private memo and payment reference off the email. */
export function paymentLetter(doc: FrozenDoc, step: Obligation, payment: StepPayment, next: Obligation | undefined, link: string): Letter {
  const held = payment.method === "trust";
  const amount = amountWithCurrency(payment.amountCents, doc.currency);
  const method = methodSays(payment.method);
  const from = oneLine(doc.from.name);
  const isTransfer = doc.signers.length === 1 && payment.method === "e-transfer";
  const rows = [{ label: "For", value: oneLine(step.text) }];
  if (!held && !isTransfer && method) rows.push({ label: "Method", value: method });
  if (step.leftCents) {
    rows.push({ label: "Left on this step", value: amountWithCurrency(step.leftCents, doc.currency) });
    if (step.date) rows.push({ label: "Due", value: dayOf(step.date) });
    else if (step.due) rows.push({ label: "Due", value: oneLine(step.due) });
  }
  if (next && next.id !== step.id) rows.push({ label: "Next", value: oneLine(stepLine(next, doc.currency, amountWithCurrency)) });
  return {
    preview: oneLine(doc.title),
    lead: [held
      ? `${from} recorded ${amount} held in trust${payment.heldBy ? ` by ${oneLine(payment.heldBy)}` : ""}.`
      : `${from} recorded ${isTransfer ? "your e-Transfer" : "a payment"} of ${amount}.`],
    card: { kicker: `${held ? "Held in trust" : "Payment receipt"} · ${dayOf(payment.paidOn)}`, title: oneLine(doc.title), rows },
    button: { label: "Download receipt (PDF)", href: `${link}/receipt/${payment.p}.pdf` },
    after: [{ link: { label: "Open the agreement", href: link } }],
  };
}

/** A recorded refund can reduce a credit or reopen a payment. Show only
 * the relevant amount and the sender’s note for the recipient. */
export function refundLetter(doc: FrozenDoc, step: Obligation, refund: StepPayment, due: Obligations, link: string): Letter {
  const amount = (cents: number) => amountWithCurrency(cents, doc.currency);
  const method = refund.method === "trust" ? "Returned from trust" : methodSays(refund.method);
  const rows = [{ label: "For", value: oneLine(step.text) }];
  if (method) rows.push({ label: "Method", value: method });
  if (due.owedBackCents) rows.push({ label: "Owed back", value: amount(due.owedBackCents) });
  else if (step.leftCents) rows.push({ label: "Left on this step", value: amount(step.leftCents) });
  return {
    preview: oneLine(doc.title),
    lead: [`${oneLine(doc.from.name)} recorded a refund of ${amount(refund.amountCents)}.`],
    card: { kicker: `Refund · ${dayOf(refund.paidOn)}`, title: oneLine(doc.title), rows },
    ...(refund.note ? { sections: [{ title: "Note", intro: oneLine(refund.note), items: [] }] } : {}),
    button: { label: "Open the agreement", href: link },
  };
}

/** The original invoice keeps its face value. A later change may cap the
 * balance for the agreement, even when the original invoice is still open. */
export function invoiceReceiptLetter(doc: FrozenDoc, link: string, number: string | number, paid: {
  p: number; amountCents: number; owingCents: number; collectibleCents?: number;
}): Letter {
  const amount = (cents: number) => amountWithCurrency(cents, doc.currency);
  const balance = paid.collectibleCents !== undefined
    ? { label: "Agreement balance", value: paid.collectibleCents ? amount(paid.collectibleCents) : "No further payment is due." }
    : { label: "Invoice balance", value: paid.owingCents ? amount(paid.owingCents) : "Paid in full" };
  return {
    preview: oneLine(doc.title),
    lead: [`${oneLine(doc.from.name)} recorded a payment of ${amount(paid.amountCents)}.`],
    card: { kicker: "Payment receipt", title: oneLine(doc.title), rows: [{ label: "Invoice", value: String(number) }, balance] },
    button: { label: "Download receipt (PDF)", href: `${link}/receipt/${paid.p}.pdf` },
    after: [{ link: { label: "Open the agreement", href: link } }],
  };
}

export function invoiceLetter(doc: FrozenDoc, link: string, sent: { i: number; number?: string }, amount: string, due: string, note: string): Letter {
  return {
    preview: oneLine(doc.title),
    lead: [`${oneLine(doc.from.name)} sent you an invoice for ${amount}.`],
    card: {
      kicker: `Invoice ${sent.number ?? sent.i}`, title: oneLine(doc.title),
      rows: due ? [{ label: "Due", value: dayOf(due) }] : [],
    },
    ...(note ? { sections: [{ title: "Note", intro: oneLine(note), items: [] }] } : {}),
    button: { label: "Download invoice (PDF)", href: `${link}/invoice/${sent.i}.pdf` },
    after: [{ link: { label: "Open the agreement", href: link } }],
  };
}

/** An invoice the business took back. The client may be about to pay it. */
export function invoiceVoidedLetter(doc: FrozenDoc, link: string, number: string | number, amount: string, note: string): Letter {
  return {
    preview: "There is nothing to pay on it.",
    lead: [`${oneLine(doc.from.name)} voided invoice ${number} for ${amount}. There is nothing to pay on it.`],
    ...(note ? { quote: oneLine(note) } : {}),
    card: { kicker: `Invoice ${number} · Voided`, title: oneLine(doc.title) },
    button: { label: "Open the agreement", href: link },
  };
}

/** What a new revision reads differently, for the email about it. A long list ends on the page. */
export function whatChanged(changes: { say: string }[], most = 6): NonNullable<Letter["sections"]>[number] {
  const left = changes.length - most;
  return {
    title: "What changed",
    items: changes.slice(0, most).map((one) => clip(one.say, 240)),
    ...(left > 0 ? { more: `And ${left} more ${left === 1 ? "change" : "changes"}, marked on the page.` } : {}),
  };
}

/** What each side agreed to, from the signed version: the business's lines, the client's answers and ticks. */
export function agreedBySide(frozen: FrozenDoc): { business: string[]; client: string[]; both: string[] } {
  const business: string[] = [];
  const client: string[] = [];
  const shared: string[] = [];
  for (const part of frozen.parts) {
    switch (part.kind) {
      case "lines":
        for (const line of part.lines) business.push(clip(line.qty === 1 && !line.unit ? line.text : `${line.text}, ${line.qty}${line.unit ? ` ${unitWord(line.qty, line.unit)}` : ""}`));
        break;
      case "choice":
        client.push(clip(`${part.ask.replace(/[?:]\s*$/, "")}: ${part.picked.text}`));
        break;
      case "field":
        if (part.value !== undefined && part.value !== "") client.push(clip(`${part.ask.replace(/[?:]\s*$/, "")}: ${part.type === "date" && /^\d{4}-\d\d-\d\d$/.test(String(part.value)) ? dayOf(`${part.value}T00:00:00Z`) : part.value}`));
        break;
      case "acknowledge":
        client.push(clip(part.text));
        break;
      case "term":
        shared.push(clip(part.term.says));
        break;
    }
  }
  return { business, client, both: shared };
}

/** Use the actual signer for a single signature. Keep group subjects short and unambiguous. */
export function senderSubject(frozen: FrozenDoc, signedBy: Signature[]) {
  const what = frozen.change ? `change order ${frozen.change.k}` : "your agreement";
  if (frozen.signers.length === 1) {
    const name = clip(signedBy[0]?.name || frozen.signers[0]!.name, 52);
    if (name) return `${name} signed ${what}`;
  }
  return `Everyone signed ${what}`;
}

/** The completed-copy email for one person. */
export function completedLetter(input: CompletedInput): Letter {
  const { frozen, person, side, due } = input;
  const business = oneLine(frozen.from.name);
  const title = oneLine(frozen.title);
  const signers = input.signedBy.length ? input.signedBy : frozen.signers.map((one) => ({ name: one.name, at: "" }));
  const names = signers.map((one) => oneLine(one.name));
  const last = signers.map((one) => one.at).filter(Boolean).sort().at(-1);
  const order = frozen.change ? `Change order ${frozen.change.k} to ${title}` : title;
  const first = oneLine(person.name).split(" ")[0] || oneLine(person.name);

  if (frozen.n === 1 && !frozen.change && isPersonalPdf(frozen)) {
    return {
      preview: "Your signed PDF is attached. Only you received this copy.",
      lead: [
        "You signed this PDF. Your copy is attached.",
        "YesDoc hasn’t sent it to the original sender. To send it back, attach the PDF to your reply.",
      ],
      card: {
        kicker: `Signed${last ? ` ${dayOf(last, input.timeZone)}` : ""}`,
        title: title === "Document to sign" ? "Your signed PDF" : title,
        signed: `Signed by ${inList(names)}`,
      },
      button: { label: "View your signed PDF", href: input.link },
      note: "Keep this link private. Anyone with it can view the signed PDF.",
      after: [{ before: "Check the attached PDF at ", link: { label: input.check.replace(/^https?:\/\//, ""), href: input.check }, after: "." }],
    };
  }

  const plan = !frozen.change && !frozen.form && side !== "copy" ? retainerSnapshot(due, frozen.totalCents) : undefined;
  if (plan) {
    const { term, next } = plan;
    const date = (iso: string) => dayOf(`${iso}T00:00:00Z`);
    const rows = [];
    if (next) rows.push({ label: next.status === "overdue" ? "Overdue" : "Next payment", value: `${money(next.leftCents!, frozen.currency)} · ${date(next.date!)}` });
    if (term.noticeBy) rows.push({ label: "Notice deadline", value: date(term.noticeBy) });
    rows.push({ label: term.status === "Renews" ? "Auto-renews after" : term.status, value: date(term.ends) });
    return {
      preview: `${inList(names)} signed · PDF attached`,
      lead: ["Your signed PDF is attached."],
      card: {
        kicker: last ? `Signed ${dayOf(last, input.timeZone)}` : "Signed",
        title,
        ...(side === "sender" ? {} : { from: business }),
        signed: `Signed by ${inList(names)}`,
        total: amountWithCurrency(frozen.totalCents, frozen.currency),
        rows,
      },
      senderCopy: side === "sender",
      button: { label: "View signed agreement", href: input.link },
      note: "Keep this link private. It shows the latest payments and changes.",
      after: [
        { link: { label: "Verify PDF", href: input.check } },
        ...(input.repliesReach ? [{ before: `Reply to reach ${input.repliesReach}.` }] : []),
      ],
    };
  }

  const lead = side === "copy"
    ? [`${business} sent you a signed copy of ${order} for your records. No signature or payment is requested from you.`]
    : side === "sender"
      ? ["Your sealed PDF is attached for your records."]
      : [`Hello ${first},`, "Everyone has signed. Your PDF is attached."];

  // Every copy already shows the signed price in the summary.
  const agreed = agreedBySide(frozen);
  const clients = frozen.signers.filter(s => s.email.trim().toLowerCase() !== frozen.from.email?.trim().toLowerCase());
  const clientName = clients.length === frozen.signers.length ? inList(names) : inList(clients.map(s => oneLine(s.name))) || "Client";
  const sections: NonNullable<Letter["sections"]> = [];
  if (frozen.change) {
    const cash = (cents: number) => money(cents, frozen.currency);
    const delta = frozen.totalCents - frozen.change.wasTotalCents;
    const summary = [];
    if (delta && !frozen.change.wasUnpriced && frozen.parts.some(part => part.kind === "lines")) {
      summary.push(`The total changed from ${cash(frozen.change.wasTotalCents)} to ${cash(frozen.totalCents)}, a ${cash(Math.abs(delta))} ${delta > 0 ? "increase" : "decrease"}${frozen.taxCents ? " including tax" : ""}.`);
    }
    if (input.creditedCents && !due?.owedBackCents) {
      summary.push(`${cash(input.creditedCents)} already credited. ${cash((due?.agreedCents ?? frozen.totalCents) - input.creditedCents)} remaining on the agreement.`);
    }
    sections.push({ title: "What changed", intro: summary.join(" "), items: frozen.change.changes.map(one => clip(one, 200)) });
  }
  // The reader's own side first.
  const sides: ("business" | "client")[] = side === "signer" ? ["client", "business"] : ["business", "client"];
  for (const who of frozen.change ? [] : sides) {
    if (who === "business" && agreed.business.length) sections.push({ title: side === "sender" ? "Your scope" : `${business} agreed to`, items: agreed.business });
    if (who === "client" && agreed.client.length) sections.push({ title: side === "signer" ? "You agreed to" : `${clientName} agreed to`, items: agreed.client });
  }
  if (!frozen.change && agreed.both.length) sections.push({ title: "Both sides", items: agreed.both });
  const steps = due?.steps ?? [];
  if (due?.owedBackCents) {
    sections.unshift({ title: "Balance to review", intro: `Recorded payments and credits are ${money(due.owedBackCents, frozen.currency)} above the signed total. Confirm how to return the difference.`, items: [] });
  }
  if (steps.length) {
    // The first six rows may all be complete, or out of date order.
    const next = due?.next;
    const rest = steps.filter(step => step.id !== next?.id);
    const ordered = next ? [next, ...rest.filter(step => !settledStatus(step.status)), ...rest.filter(step => settledStatus(step.status))] : steps;
    sections.push({
      title: "Schedule",
      ...(due?.next || due?.owedBackCents ? {} : { intro: "Everything in the schedule is done." }),
      items: ordered.slice(0, 6).map(step => `${step === next ? "Next · " : ""}${stepLine(step, frozen.currency)}`),
      ...(steps.length > 6 ? { more: `${steps.length - 6} more in the agreement.` } : {}),
    });
  }

  const check = input.check;
  return {
    preview: side === "sender" ? `${clip(order, 85)} · Sealed PDF attached` : side === "copy" ? "Signed PDF attached for your records. No action needed." : `${inList(names)} signed. Your signed PDF is attached.`,
    lead,
    card: {
      kicker: `${side === "sender" ? "Fully signed" : "Signed"}${last ? ` ${dayOf(last, input.timeZone)}` : ""}`,
      title: order,
      ...(side === "sender" ? {} : { from: business }),
      ...(frozen.totalCents || frozen.parts.some(p => p.kind === "lines") ? { total: amountWithCurrency(frozen.totalCents, frozen.currency) } : {}),
      signed: `Signed by ${inList(names)}`,
    },
    sections: side === "copy" ? [] : sections,
    senderCopy: side === "sender",
    button: { label: side === "sender" ? "View signed agreement" : "Open the signed agreement", href: input.link },
    note: side === "sender" ? "Keep this link private. It shows the latest changes and payments." : "The link shows the latest changes and payments. Keep it private.",
    after: [
      { before: "Check the attached PDF at ", link: { label: check.replace(/^https?:\/\//, ""), href: check }, after: "." },
      ...(input.repliesReach ? [{ before: `Reply to this email to reach ${input.repliesReach}.` }] : []),
    ],
  };
}
