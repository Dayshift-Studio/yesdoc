import { taxOn } from "@yesdoc/schema";

import { fingerprint } from "./canonical.ts";

/** A line on the document. Money is in cents.
 *  - "fixed": always on.
 *  - "optional": the reader can tick it on or off; `on` is where it starts.
 *  - "choice": one line of a `group`; the reader picks exactly one per group,
 *    `on` marks the one picked to start with. */
export type Item = {
  id: string;
  text: string;
  qty: number;
  unit?: string;
  unitCents: number;
  kind?: "fixed" | "optional" | "choice";
  group?: string;
  on?: boolean;
  /** When set, the reader may change the quantity within these bounds. */
  qtyRange?: { min: number; max: number };
  /** What the line includes (documents of parts only). */
  features?: string[];
};

export type Signer = {
  id: string;
  name: string;
  /** Where the one-time code goes. Set by the sender, never typed by the signer. */
  email: string;
  /** A mobile number in international form, such as +15875550123. When set,
   * and the install can send texts, the one-time code goes to this number by
   * text message instead of to the email. Set by the sender. */
  phone?: string;
  /** Optional signing step (1, 2, ...). Later steps wait until earlier steps finish. */
  order?: number;
};

export type Party = { name: string; address?: string; email?: string; phone?: string };

/** What the sender writes. Nothing here is a total: totals are worked out. */
export type Draft = {
  id: string;
  title: string;
  from: Party;
  to: Party;
  /** The document's own date, as the sender gives it (YYYY-MM-DD). */
  date: string;
  intro?: string;
  items: Item[];
  /** Tax in basis points (500 = 5%). */
  taxBps: number;
  taxBpsHundredths?: number;
  taxLabel?: string;
  taxNumber?: string;
  currency: string;
  terms?: string;
  /** Notices the sender is required to show, such as a cancellation right. */
  notices?: string[];
  signers: Signer[];
};

/** What the reader changed on the live page. */
export type Picks = {
  on?: Record<string, boolean>;
  choice?: Record<string, string>;
  qty?: Record<string, number>;
};

export type FrozenLine = {
  id: string;
  text: string;
  qty: number;
  unit?: string;
  unitCents: number;
  cents: number;
  /** What the line includes, when the sender listed it. */
  features?: string[];
};

/** One version of the document, as it will be signed. Never changed. */
export type Frozen = {
  draftId: string;
  n: number;
  title: string;
  from: Party;
  to: Party;
  date: string;
  intro?: string;
  lines: FrozenLine[];
  left: { id: string; text: string }[];
  subtotalCents: number;
  taxBps: number;
  taxBpsHundredths?: number;
  taxLabel?: string;
  taxNumber?: string;
  taxCents: number;
  totalCents: number;
  currency: string;
  terms?: string;
  notices: string[];
  signers: Signer[];
};

export class PickError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PickError";
  }
}

/** Lines in force for these picks, checked against what the sender allowed. */
export function linesFor(draft: Draft, picks: Picks = {}) {
  const ids = new Set(draft.items.map((item) => item.id));
  for (const id of [...Object.keys(picks.on ?? {}), ...Object.keys(picks.qty ?? {})])
    if (!ids.has(id)) throw new PickError(`No line ${id}`);

  const groups = new Map<string, Item[]>();
  for (const item of draft.items)
    if (item.kind === "choice") {
      if (!item.group) throw new PickError(`Line ${item.id} has no group`);
      groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
    }
  for (const group of Object.keys(picks.choice ?? {}))
    if (!groups.has(group)) throw new PickError(`No choice ${group}`);

  const chosen = new Map<string, string>();
  for (const [group, items] of groups) {
    const picked = picks.choice?.[group] ?? items.find((i) => i.on)?.id ?? items[0]!.id;
    if (!items.some((i) => i.id === picked))
      throw new PickError(`${picked} is not a choice in ${group}`);
    chosen.set(group, picked);
  }

  const kept: FrozenLine[] = [];
  const left: { id: string; text: string }[] = [];
  for (const item of draft.items) {
    const kind = item.kind ?? "fixed";
    const asked = picks.on?.[item.id];
    if (kind === "fixed" && asked === false)
      throw new PickError(`Line ${item.id} cannot be taken off`);
    if (kind === "choice" && asked !== undefined)
      throw new PickError(`Pick ${item.id} through its group`);
    const on =
      kind === "fixed" ||
      (kind === "optional" && (asked ?? item.on ?? false)) ||
      (kind === "choice" && chosen.get(item.group!) === item.id);
    let qty = item.qty;
    const askedQty = picks.qty?.[item.id];
    if (askedQty !== undefined) {
      if (!item.qtyRange) throw new PickError(`Line ${item.id} has a set quantity`);
      if (!Number.isInteger(askedQty) || askedQty < item.qtyRange.min || askedQty > item.qtyRange.max)
        throw new PickError(`Quantity for ${item.id} must be ${item.qtyRange.min} to ${item.qtyRange.max}`);
      qty = askedQty;
    }
    if (!Number.isSafeInteger(qty) || qty < 0 || !Number.isSafeInteger(item.unitCents))
      throw new PickError(`Line ${item.id} needs whole numbers`);
    if (on)
      kept.push({ id: item.id, text: item.text, qty, unit: item.unit, unitCents: item.unitCents, cents: qty * item.unitCents, ...(item.features?.length ? { features: item.features } : {}) });
    else left.push({ id: item.id, text: item.text });
  }
  return { kept, left };
}

/** Works out the totals and freezes the document as version `n`. The page's
 * own totals are never trusted: they are worked out here from the picks. */
export function freeze(draft: Draft, picks: Picks, n: number): { frozen: Frozen; fingerprint: string } {
  if (!Number.isSafeInteger(draft.taxBps) || draft.taxBps < 0) throw new PickError("Tax must be whole basis points");
  if (draft.signers.length === 0) throw new PickError("A document needs a signer");
  const { kept, left } = linesFor(draft, picks);
  const subtotalCents = kept.reduce((sum, line) => sum + line.cents, 0);
  // Rounded half up to the cent.
  const taxCents = taxOn(subtotalCents, { bps: draft.taxBps, bpsHundredths: draft.taxBpsHundredths });
  const frozen: Frozen = {
    draftId: draft.id,
    n,
    title: draft.title,
    from: draft.from,
    to: draft.to,
    date: draft.date,
    intro: draft.intro,
    lines: kept,
    left,
    subtotalCents,
    taxBps: draft.taxBps,
    ...(draft.taxBpsHundredths ? { taxBpsHundredths: draft.taxBpsHundredths } : {}),
    taxLabel: draft.taxLabel,
    ...(draft.taxNumber ? { taxNumber: draft.taxNumber } : {}),
    taxCents,
    totalCents: subtotalCents + taxCents,
    currency: draft.currency,
    terms: draft.terms,
    notices: draft.notices ?? [],
    signers: draft.signers,
  };
  return { frozen, fingerprint: fingerprint(frozen) };
}

export function money(cents: number, currency = "CAD") {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}$${whole}.${String(abs % 100).padStart(2, "0")}${currency === "CAD" || currency === "USD" ? "" : ` ${currency}`}`;
}

/** A standalone amount must distinguish Canadian and US dollars. */
export function amountWithCurrency(cents: number, currency: string): string {
  return money(cents, currency) + (currency === "CAD" || currency === "USD" ? " " + currency : "");
}
