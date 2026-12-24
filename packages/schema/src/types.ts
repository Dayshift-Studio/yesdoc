// The shape of a yesdoc document. `yesdoc.schema.json` says the same thing for
// tools that read JSON Schema; the tests keep the two in step.

export type Party = { name: string; address?: string; email?: string; phone?: string };

export type Signer = {
  id: string;
  name: string;
  /** Where the one-time code goes. Set by the sender, never typed by the signer. */
  email: string;
  /** A mobile number in international form, such as +15875550123. When set,
   * and the install can send texts, the one-time code goes to this number by
   * text message instead of to the email. Set by the sender. */
  phone?: string;
  /** Optional signing step (1, 2, ...). Signers in a later step wait until earlier steps finish. */
  order?: number;
};

/** Someone who does not sign, but receives the completed sealed copy once everyone signs. */
export type CopyRecipient = { name?: string; email: string };

/** A priced line. Money is in cents.
 *  - "fixed": always on.
 *  - "optional": the reader can tick it on or off; `on` is where it starts.
 *  - "choice": one line of a `group`; the reader picks exactly one per group,
 *    and `on` marks the one picked to start with. */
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
  /** What this line includes, a few short points. Lines of a group that
   * have them are laid side by side for the reader to compare. */
  features?: string[];
};

/** Shows a part only while something earlier is picked: a priced line
 * (always on if fixed, ticked if optional, picked if one of a group), or one
 * answer to an earlier question. A part that isn't shown asks nothing and is
 * left out of what is signed. */
export type When = { line: string } | { choice: string; is: string };

/** A title above the parts that follow. */
export type HeadingPart = { kind: "heading"; id: string; text: string; when?: When };
/** Words to read. Blank lines split paragraphs. */
export type TextPart = { kind: "text"; id: string; text: string; when?: When };
/** Words the sender is required to show, such as a cancellation right. */
export type NoticePart = { kind: "notice"; id: string; text: string; when?: When };
/** Priced lines. All the lines of a document add up to its total. */
export type LinesPart = { kind: "lines"; id: string; title?: string; items: Item[] };
/** A question with set answers and no price, such as a start date. The reader
 * picks one. `picked` is where it starts; without it the reader must pick. */
export type ChoicePart = {
  kind: "choice";
  id: string;
  ask: string;
  options: { id: string; text: string }[];
  picked?: string;
  when?: When;
};
/** Something the reader fills in. It must be filled unless `required` is false. */
export type FieldPart =
  | { kind: "field"; id: string; ask: string; type: "text"; required?: boolean; maxLength?: number; when?: When }
  | { kind: "field"; id: string; ask: string; type: "number"; required?: boolean; min?: number; max?: number; when?: When }
  | { kind: "field"; id: string; ask: string; type: "date"; required?: boolean; min?: string; max?: string; when?: When };
/** A statement the reader must tick before they can sign. */
export type AcknowledgePart = { kind: "acknowledge"; id: string; text: string; when?: When };

/** When a step of a schedule falls due: on a set date, a number of days
 * after signing, or a number of days before (negative) or after a date the
 * reader fills in. */
export type Due = { date: string } | { afterSigning: number } | { field: string; days: number };

/** One step of a schedule: a payment, a milestone, or both. Money is a share
 * of the total in basis points (`percent`, 3000 = 30%), a set amount in cents
 * (`cents`), or what is left of the total once the other steps are paid
 * (`rest`). A step with none is a date to keep, with nothing to pay.
 *
 * `every: "month"` is one payment for each month of the document's term. It
 * comes to the lines priced by the month (`unit: "month"`), with tax, or to
 * `cents` in a document with no lines. The first falls on `due`, or the day
 * the term starts. The payments follow the term: a renewal adds them and an
 * early end stops the later ones. */
export type Step = { id: string; text: string; due?: Due; percent?: number; cents?: number; rest?: true; every?: "month" };

/** Dates and payments, worked out from the total and the reader's answers. */
export type SchedulePart = { kind: "schedule"; id: string; title?: string; steps: Step[]; when?: When };

/** One step of a refund ladder: cancelling at least `before` days ahead gets `percent` of what was paid back. */
export type Rung = { id: string; before: number; percent: number };

/** Refunds by notice: the earlier the reader cancels, the more comes back.
 * `from` is the id of a date field the days count back from (the event, the
 * move-in day); with it, each step shows the last day it holds. One step
 * must have `before` 0: what holds closest to the date. */
export type LadderPart = { kind: "ladder"; id: string; title?: string; from?: string; rungs: Rung[]; when?: When };

/** How long the agreement runs: `months` from when it starts (on signing
 * unless `starts` says otherwise), then it ends or, with `renews`, renews
 * until either side gives `noticeDays` of notice. It renews for the same
 * length, or for `renewMonths` at a time: 6 months, then month to month, is
 * `months` 6 and `renewMonths` 1. */
export type TermPart = { kind: "term"; id: string; title?: string; months: number; starts?: Due; renews?: boolean; renewMonths?: number; noticeDays?: number; when?: When };

export type Part = HeadingPart | TextPart | NoticePart | LinesPart | ChoicePart | FieldPart | AcknowledgePart | SchedulePart | LadderPart | TermPart;

/** What the sender writes. Nothing here is a total: totals are worked out. */
export type Doc = {
  /** The schema version. */
  yesdoc: 1;
  id: string;
  title: string;
  from: Party;
  to: Party;
  /** The document's own date, as the sender gives it (YYYY-MM-DD). */
  date: string;
  /** Three capital letters, such as CAD. */
  currency: string;
  /** Tax on the lines, in basis points (500 = 5%), with the sender's tax
   * registration number when they have one (a GST/HST number in Canada), so
   * the agreement and its receipts can stand as tax invoices. */
  tax?: { bps: number; /** For a finer rate, hundredths of a bps: 1497 and 50 are 14.975%. */ bpsHundredths?: number; label?: string; number?: string };
  parts: Part[];
  signers: Signer[];
  /** People who do not sign, but automatically receive the sealed copy once everyone signs. */
  cc?: CopyRecipient[];
  /** Optional ISO-8601 timestamp with timezone after which the agreement expires and can no longer be signed. */
  expiresAt?: string;
  /** The time zone the agreement's days are counted in, such as
   * "America/Edmonton": due dates and the last day to give notice run to
   * midnight there. The install's own zone when left out. */
  timeZone?: string;
  /** A PDF the sender already uses (such as a board form), signed on its own
   * pages. The parts then say what the form agrees to and what comes next;
   * the form's pages are what is signed. */
  form?: Form;
  /** Always "person": people sign for themselves, with a code emailed to
   * them. Agents read, ask and propose; they never sign. Kept only so
   * documents that still say it stay valid. */
  whoMaySign?: WhoMaySign;
  /** The sender's look (logo, colours, type), as YesDoc keeps it: the SHA-256
   * of the brand it was sent with. Set by YesDoc, never by an agent: it only
   * styles the letterhead and buttons, never what the agreement says. */
  brand?: string;
};

export type WhoMaySign = "person";

/** What a signer puts at a place on the form. */
export type PlaceKind = "signature" | "initials" | "date" | "name" | "text" | "check";

/** Where one signer signs, initials, dates, prints their name, or fills a text/checkbox field.
 * Points from the bottom left of the page; `y` is the line the mark sits on. */
export type Place = {
  signer: string;
  kind: PlaceKind;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Optional stable identifier for a signer-filled field (`text` or `check`). */
  id?: string;
  /** Optional short label shown to the signer for a `text` or `check` field. */
  label?: string;
  /** Whether a `text` or `check` field must be completed before signing. */
  required?: boolean;
};

/** Text or a checkmark filled onto the form by the sender before it is signed. */
export type FormFill =
  | { kind: "text"; text: string; page: number; x: number; y: number; w: number; h: number }
  | { kind: "check"; page: number; x: number; y: number; w: number; h: number };

export type Form = {
  /** SHA-256 of the uploaded PDF, as the upload gave it. */
  pdf: string;
  /** The file's name, for people. */
  name?: string;
  places: Place[];
  /** Optional text or checkmarks filled onto the form by the sender before sending. */
  fills?: FormFill[];
  /** Set by YesDoc, never by an agent: the form's pages already carry each
   * signer's ink signature, signed in person on the business's own device.
   * Nobody signs it at the link; YesDoc records and seals it as it was
   * signed. `places` is then empty. */
  signedOnPaper?: true;
};

/** What the reader changed or filled in. Keys are ids from the document. */
export type Answers = {
  /** Optional lines ticked on or off, by line id. */
  on?: Record<string, boolean>;
  /** The line picked in each group of "choice" lines, by group. */
  group?: Record<string, string>;
  /** Quantities, by line id, where the sender set a `qtyRange`. */
  qty?: Record<string, number>;
  /** The option picked in each choice part, by part id. */
  choice?: Record<string, string>;
  /** What was typed in each field part, by part id. */
  field?: Record<string, string | number>;
  /** Acknowledge parts that were ticked, by part id. */
  ack?: Record<string, boolean>;
};

/** One thing to fix: where it is, and what to do about it. */
export type Problem = { at: string; problem: string };
