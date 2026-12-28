import { hidden } from "./when.ts";
import { hasUnseen } from "./unseen.ts";
import { byMonth } from "./schedule.ts";
import { isTimeZone } from "./zones.ts";
import type { Answers, Doc, Item, Part, Problem } from "./types.ts";

/** A mobile number in international (E.164) form. */
export const PHONE = /^\+[1-9]\d{7,14}$/;

export const SCHEMA_VERSION = 1;
export const PART_KINDS = ["heading", "text", "notice", "lines", "choice", "field", "acknowledge", "schedule", "ladder", "term"] as const;

const ID = /^[A-Za-z0-9._-]{1,64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
/** The currencies this runtime knows. One that can't list them lets any three letters pass. */
const CURRENCIES = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : []);
/** What a document's lines can add up to, in cents, so every total and tax stays exact. */
const MOST_CENTS = 900_000_000_000;
const MAX_TEXT = 20000;
const MAX_LINE = 500;

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

function realDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Collects problems while walking a value. */
class Walk {
  problems: Problem[] = [];
  say(at: string, problem: string) {
    this.problems.push({ at: at || "(document)", problem });
  }
  /** An object with only the keys allowed. Says what is missing or extra. */
  rec(v: unknown, at: string, what: string, required: string[], optional: string[] = []): Rec | undefined {
    if (!isRec(v)) {
      this.say(at, `${what} must be an object with ${required.join(", ")}.`);
      return undefined;
    }
    for (const k of required)
      if (!own(v, k) || v[k] === undefined) this.say(at, `${what} is missing "${k}". Add it.`);
    const allowed = [...required, ...optional];
    for (const k of Object.keys(v))
      if (!allowed.includes(k))
        this.say(`${at ? `${at}.` : ""}${k}`, `${what} has no key "${k}". Remove it. The keys are: ${allowed.join(", ")}.`);
    return v;
  }
  has = (o: Rec, k: string) => own(o, k) && o[k] !== undefined;
  str(o: Rec, k: string, at: string, max = MAX_LINE) {
    if (!this.has(o, k)) return;
    const v = o[k];
    if (typeof v !== "string" || v.trim() === "") this.say(`${at}.${k}`, `"${k}" must be text and not empty.`);
    else if (v.length > max) this.say(`${at}.${k}`, `"${k}" is ${v.length} characters. Keep it to ${max} or fewer.`);
    else if (hasUnseen(v)) this.say(`${at}.${k}`, `"${k}" holds characters people can't see (hidden tags, direction overrides or zero-width spaces). Take them out: what a person reads must be all there is.`);
  }
  id(o: Rec, at: string, k = "id") {
    if (!this.has(o, k)) return;
    const v = o[k];
    if (typeof v !== "string" || !ID.test(v))
      this.say(`${at}.${k}`, `"${k}" must be 1 to 64 letters, digits, dots, dashes or underscores, such as "labour" or "start-date".`);
  }
  int(o: Rec, k: string, at: string, min?: number, max?: number) {
    if (!this.has(o, k)) return;
    const v = o[k];
    const range = min !== undefined && max !== undefined ? ` from ${min} to ${max}` : min !== undefined ? ` of ${min} or more` : "";
    if (!isInt(v) || (min !== undefined && v < min) || (max !== undefined && v > max))
      this.say(`${at}.${k}`, `"${k}" must be a whole number${range}.`);
  }
  bool(o: Rec, k: string, at: string) {
    if (this.has(o, k) && typeof o[k] !== "boolean") this.say(`${at}.${k}`, `"${k}" must be true or false.`);
  }
  date(o: Rec, k: string, at: string) {
    if (this.has(o, k) && !realDate(o[k])) this.say(`${at}.${k}`, `"${k}" must be a real date written as YYYY-MM-DD, such as 2026-12-01.`);
  }
  email(o: Rec, k: string, at: string) {
    if (!this.has(o, k)) return;
    const v = o[k];
    if (typeof v !== "string" || v.length > 254 || !EMAIL.test(v)) this.say(`${at}.${k}`, `"${k}" must be one email address, such as sam@example.com.`);
  }
}

function party(w: Walk, v: unknown, at: string) {
  const o = w.rec(v, at, `"${at}"`, ["name"], ["address", "email", "phone"]);
  if (!o) return;
  w.str(o, "name", at);
  w.str(o, "address", at);
  w.email(o, "email", at);
  w.str(o, "phone", at, 64);
}

function item(w: Walk, v: unknown, at: string) {
  const o = w.rec(v, at, "A line", ["id", "text", "qty", "unitCents"], ["unit", "kind", "group", "on", "qtyRange", "features"]);
  if (!o) return;
  w.id(o, at);
  w.str(o, "text", at);
  w.int(o, "qty", at, 0);
  if (w.has(o, "unitCents") && !isInt(o.unitCents))
    w.say(`${at}.unitCents`, `"unitCents" must be a whole number of cents: 24000 for $240.00.`);
  w.str(o, "unit", at, 32);
  w.bool(o, "on", at);
  const kind = w.has(o, "kind") ? o.kind : "fixed";
  if (kind !== "fixed" && kind !== "optional" && kind !== "choice")
    w.say(`${at}.kind`, `"kind" must be "fixed", "optional" or "choice". Leave it out for a line that is always on.`);
  if (kind === "choice") {
    if (!w.has(o, "group")) w.say(at, `A "choice" line needs a "group": give the same group to every line the reader picks between.`);
  } else if (w.has(o, "group")) w.say(`${at}.group`, `Only "choice" lines have a "group". Remove it, or set "kind" to "choice".`);
  w.str(o, "group", at, 64);
  if (w.has(o, "features")) {
    if (!Array.isArray(o.features) || o.features.length === 0 || o.features.length > 8)
      w.say(`${at}.features`, `"features" is a list of 1 to 8 short points: what this line includes.`);
    else
      o.features.forEach((point, i) => {
        if (typeof point !== "string" || !point.trim() || point.length > 120) w.say(`${at}.features[${i}]`, `Each point is text, not empty, up to 120 characters.`);
      });
  }
  if (w.has(o, "qtyRange")) {
    const r = w.rec(o.qtyRange, `${at}.qtyRange`, `"qtyRange"`, ["min", "max"]);
    if (r) {
      w.int(r, "min", `${at}.qtyRange`, 0);
      w.int(r, "max", `${at}.qtyRange`, 0);
      if (isInt(r.min) && isInt(r.max) && r.min >= 0 && r.max >= 0) {
        if (r.min > r.max) w.say(`${at}.qtyRange`, `"min" is above "max". Swap them.`);
        else if (isInt(o.qty) && (o.qty < r.min || o.qty > r.max))
          w.say(`${at}.qty`, `"qty" is ${o.qty} but "qtyRange" allows ${r.min} to ${r.max}. Start inside the range.`);
      }
    }
  }
}

function part(w: Walk, v: unknown, at: string) {
  if (!isRec(v) || typeof v.kind !== "string" || !(PART_KINDS as readonly string[]).includes(v.kind)) {
    w.say(at, `A part needs a "kind": one of ${PART_KINDS.join(", ")}.`);
    return;
  }
  const what = `A "${v.kind}" part`;
  switch (v.kind) {
    case "heading": {
      const o = w.rec(v, at, what, ["kind", "id", "text"], ["when"])!;
      w.id(o, at);
      w.str(o, "text", at);
      whenShape(w, o, at);
      break;
    }
    case "text":
    case "notice":
    case "acknowledge": {
      const o = w.rec(v, at, what, ["kind", "id", "text"], ["when"])!;
      w.id(o, at);
      w.str(o, "text", at, MAX_TEXT);
      whenShape(w, o, at);
      break;
    }
    case "lines": {
      const o = w.rec(v, at, what, ["kind", "id", "items"], ["title"])!;
      w.id(o, at);
      w.str(o, "title", at);
      if (!w.has(o, "items")) break;
      if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 200)
        w.say(`${at}.items`, `"items" must be a list of 1 to 200 lines.`);
      else o.items.forEach((it, i) => item(w, it, `${at}.items[${i}]`));
      break;
    }
    case "choice": {
      const o = w.rec(v, at, what, ["kind", "id", "ask", "options"], ["picked", "when"])!;
      w.id(o, at);
      w.str(o, "ask", at);
      whenShape(w, o, at);
      w.id(o, at, "picked");
      if (!w.has(o, "options")) break;
      if (!Array.isArray(o.options) || o.options.length < 2 || o.options.length > 50) {
        w.say(`${at}.options`, `"options" must be a list of 2 to 50 answers, each with an "id" and "text".`);
        break;
      }
      const seen = new Set<string>();
      o.options.forEach((opt, i) => {
        const p = w.rec(opt, `${at}.options[${i}]`, "An option", ["id", "text"]);
        if (!p) return;
        w.id(p, `${at}.options[${i}]`);
        w.str(p, "text", `${at}.options[${i}]`);
        if (typeof p.id === "string") {
          if (seen.has(p.id)) w.say(`${at}.options[${i}].id`, `Two options are called "${p.id}". Give each its own id.`);
          seen.add(p.id);
        }
      });
      if (typeof o.picked === "string" && ID.test(o.picked) && !seen.has(o.picked))
        w.say(`${at}.picked`, `"picked" is "${o.picked}", which is not one of the options: ${[...seen].join(", ")}.`);
      break;
    }
    case "schedule": {
      const o = w.rec(v, at, what, ["kind", "id", "steps"], ["title", "when"])!;
      w.id(o, at);
      w.str(o, "title", at);
      whenShape(w, o, at);
      if (!w.has(o, "steps")) break;
      if (!Array.isArray(o.steps) || o.steps.length === 0 || o.steps.length > 24) {
        w.say(`${at}.steps`, `"steps" must be a list of 1 to 24 steps, each with an "id" and "text".`);
        break;
      }
      let rest = -1;
      o.steps.forEach((s, i) => {
        const sat = `${at}.steps[${i}]`;
        const p = w.rec(s, sat, "A step", ["id", "text"], ["due", "percent", "cents", "rest", "every"]);
        if (!p) return;
        w.id(p, sat);
        w.str(p, "text", sat);
        w.int(p, "percent", sat, 1, 10000);
        w.int(p, "cents", sat, 0);
        if (w.has(p, "rest") && p.rest !== true) w.say(`${sat}.rest`, `"rest" is true, or left out.`);
        if (w.has(p, "every") && p.every !== "month") w.say(`${sat}.every`, `"every" is "month", or left out for a step that happens once.`);
        const money = ["percent", "cents", "rest"].filter((k) => w.has(p, k));
        if (w.has(p, "every") && (w.has(p, "percent") || w.has(p, "rest"))) w.say(sat, `A monthly payment comes to the lines priced by the month. Leave out "percent" and "rest".`);
        if (money.length > 1) w.say(sat, `A step is paid by "percent", "cents" or "rest", not ${money.map((k) => `"${k}"`).join(" and ")}.`);
        if (p.rest === true) {
          if (rest >= 0) w.say(`${sat}.rest`, `Only one step can be "rest": it is what is left of the total.`);
          rest = i;
        }
        if (w.has(p, "due")) due(w, p.due, `${sat}.due`);
      });
      break;
    }
    case "ladder": {
      const o = w.rec(v, at, what, ["kind", "id", "rungs"], ["title", "from", "when"])!;
      w.id(o, at);
      w.str(o, "title", at);
      w.id(o, at, "from");
      whenShape(w, o, at);
      if (!w.has(o, "rungs")) break;
      if (!Array.isArray(o.rungs) || o.rungs.length === 0 || o.rungs.length > 8) {
        w.say(`${at}.rungs`, `"rungs" must be a list of 1 to 8 steps, each with an "id", "before" (days) and "percent" refunded.`);
        break;
      }
      const days = new Set<number>();
      o.rungs.forEach((r, i) => {
        const rat = `${at}.rungs[${i}]`;
        const c = w.rec(r, rat, "A step of a ladder", ["id", "before", "percent"]);
        if (!c) return;
        w.id(c, rat);
        w.int(c, "before", rat, 0, 3650);
        w.int(c, "percent", rat, 0, 100);
        if (isInt(c.before)) {
          if (days.has(c.before)) w.say(`${rat}.before`, `Two steps start ${c.before} days before. Give each step its own number of days.`);
          days.add(c.before);
        }
      });
      if (!days.has(0)) w.say(`${at}.rungs`, `One step needs "before": 0: what is refunded when cancelling closest to the date.`);
      break;
    }
    case "term": {
      const o = w.rec(v, at, what, ["kind", "id", "months"], ["title", "starts", "renews", "renewMonths", "noticeDays", "when"])!;
      w.id(o, at);
      w.str(o, "title", at);
      w.int(o, "months", at, 1, 120);
      w.bool(o, "renews", at);
      w.int(o, "renewMonths", at, 1, 120);
      if (w.has(o, "renewMonths") && o.renews !== true) w.say(`${at}.renewMonths`, `"renewMonths" is how long each renewal runs, so it needs "renews": true.`);
      w.int(o, "noticeDays", at, 0, 365);
      whenShape(w, o, at);
      if (w.has(o, "starts")) due(w, o.starts, `${at}.starts`);
      break;
    }
    case "field": {
      const type = v.type;
      if (type !== "text" && type !== "number" && type !== "date") {
        w.say(`${at}.type`, `A field's "type" must be "text", "number" or "date".`);
        break;
      }
      const extra = type === "text" ? ["maxLength"] : ["min", "max"];
      const o = w.rec(v, at, `A ${type} field`, ["kind", "id", "ask", "type"], ["required", "when", ...extra])!;
      w.id(o, at);
      w.str(o, "ask", at);
      whenShape(w, o, at);
      w.bool(o, "required", at);
      if (type === "text") w.int(o, "maxLength", at, 1, 2000);
      else if (type === "number") {
        w.int(o, "min", at);
        w.int(o, "max", at);
        if (isInt(o.min) && isInt(o.max) && o.min > o.max) w.say(at, `"min" is above "max". Swap them.`);
      } else {
        w.date(o, "min", at);
        w.date(o, "max", at);
        if (realDate(o.min) && realDate(o.max) && o.min > o.max) w.say(at, `"min" is after "max". Swap them.`);
      }
      break;
    }
  }
}

/** When something falls due or starts: a date, days after signing, or days from a date field. */
function due(w: Walk, d: unknown, dat: string) {
  if (isRec(d) && "date" in d) {
    const c = w.rec(d, dat, `"due"`, ["date"]);
    if (c) w.date(c, "date", dat);
  } else if (isRec(d) && "afterSigning" in d) {
    const c = w.rec(d, dat, `"due"`, ["afterSigning"]);
    if (c) w.int(c, "afterSigning", dat, 0, 3650);
  } else if (isRec(d) && "field" in d) {
    const c = w.rec(d, dat, `"due"`, ["field", "days"]);
    if (c) {
      w.id(c, dat, "field");
      w.int(c, "days", dat, -3650, 3650);
    }
  } else w.say(dat, `"due" is { "date": "YYYY-MM-DD" }, { "afterSigning": days } or { "field": "<id of a date field>", "days": days before (negative) or after }.`);
}

/** The shape of a part's "when". What it points at is checked in `across`. */
function whenShape(w: Walk, o: Rec, at: string) {
  if (!w.has(o, "when")) return;
  const v = o.when;
  if (isRec(v) && "line" in v) {
    const c = w.rec(v, `${at}.when`, `"when"`, ["line"]);
    if (c) w.id(c, `${at}.when`, "line");
  } else if (isRec(v) && "choice" in v) {
    const c = w.rec(v, `${at}.when`, `"when"`, ["choice", "is"]);
    if (c) {
      w.id(c, `${at}.when`, "choice");
      w.id(c, `${at}.when`, "is");
    }
  } else w.say(`${at}.when`, `"when" is { "line": "<id of a line>" } or { "choice": "<id of a question>", "is": "<id of one of its answers>" }.`);
}

/** Checks a document a sender or an agent wrote. An empty list means it is
 * valid. Each problem says where it is and what to change. */
export function check(value: unknown): Problem[] {
  const w = new Walk();
  const doc = w.rec(value, "", "A document", ["yesdoc", "id", "title", "from", "to", "date", "currency", "parts", "signers"], ["tax", "form", "cc", "expiresAt", "timeZone", "whoMaySign", "brand"]);
  if (!doc) return w.problems;
  if (w.has(doc, "brand") && (typeof doc.brand !== "string" || !/^[0-9a-f]{64}$/.test(doc.brand)))
    w.say("brand", `"brand" is set by YesDoc from the sender's brand. Leave it out, or keep it as it was.`);
  if (w.has(doc, "yesdoc") && doc.yesdoc !== SCHEMA_VERSION) w.say("yesdoc", `"yesdoc" is the schema version and must be ${SCHEMA_VERSION}.`);
  w.id(doc, "");
  w.str(doc, "title", "", 200);
  if (w.has(doc, "from")) party(w, doc.from, "from");
  if (w.has(doc, "to")) party(w, doc.to, "to");
  w.date(doc, "date", "");
  if (w.has(doc, "expiresAt")) {
    const v = doc.expiresAt;
    const iso = typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v);
    if (!iso || Number.isNaN(Date.parse(v as string)))
      w.say("expiresAt", `"expiresAt" must be an ISO timestamp with a timezone, such as 2026-12-10T17:00:00Z.`);
  }
  if (w.has(doc, "timeZone") && !isTimeZone(doc.timeZone))
    w.say("timeZone", `"timeZone" must name the time zone the business works in, such as "America/Edmonton" or "Europe/London".`);
  if (w.has(doc, "currency") && (typeof doc.currency !== "string" || !CURRENCY.test(doc.currency)))
    w.say("currency", `"currency" must be three capital letters, such as CAD or USD.`);
  else if (typeof doc.currency === "string" && CURRENCIES.size && !CURRENCIES.has(doc.currency))
    w.say("currency", `"${doc.currency}" isn't a currency. Use a three-letter code such as CAD, USD, EUR or GBP.`);
  if (w.has(doc, "tax")) {
    const t = w.rec(doc.tax, "tax", `"tax"`, ["bps"], ["bpsHundredths", "label", "number"]);
    if (t) {
      if (w.has(t, "bps") && (!isInt(t.bps) || t.bps < 0 || t.bps > 10000))
        w.say("tax.bps", `"bps" is the tax rate in hundredths of a percent, a whole number from 0 to 10000: 500 for 5%.${typeof t.bps === "number" && t.bps > 100 && t.bps < 10000 ? ` For ${+(t.bps / 100).toFixed(4)}%, use "bps": ${Math.floor(t.bps)} with "bpsHundredths": ${Math.round((t.bps % 1) * 100)}.` : ""}`);
      if (w.has(t, "bpsHundredths") && (!isInt(t.bpsHundredths) || t.bpsHundredths < 0 || t.bpsHundredths > 99 || t.bps === 10000))
        w.say("tax.bpsHundredths", `"bpsHundredths" is for a finer rate, a whole number from 0 to 99 added to "bps": 14.975% is "bps": 1497 with "bpsHundredths": 50.`);
      w.str(t, "label", "tax", 32);
      w.str(t, "number", "tax", 40);
    }
  }
  if (w.has(doc, "signers")) {
    if (!Array.isArray(doc.signers) || doc.signers.length === 0 || doc.signers.length > 20)
      w.say("signers", `"signers" must be a list of 1 to 20 people, each with an "id", "name" and "email".`);
    else {
      const seen = new Set<unknown>();
      doc.signers.forEach((s, i) => {
        const at = `signers[${i}]`;
        const o = w.rec(s, at, "A signer", ["id", "name", "email"], ["order", "phone"]);
        if (!o) return;
        w.id(o, at);
        w.str(o, "name", at);
        w.email(o, "email", at);
        if (w.has(o, "phone") && (typeof o.phone !== "string" || !PHONE.test(o.phone)))
          w.say(`${at}.phone`, `"phone" must be a mobile number in international form, such as "+15875550123".`);
        w.int(o, "order", at, 1, 20);
        if (typeof o.id === "string" && seen.has(o.id)) w.say(`${at}.id`, `Two signers are called "${o.id}". Give each its own id.`);
        seen.add(o.id);
      });
    }
  }
  if (w.has(doc, "cc")) {
    if (!Array.isArray(doc.cc) || doc.cc.length > 10)
      w.say("cc", `"cc" must be a list of up to 10 recipients, each with an "email" and optional "name".`);
    else {
      doc.cc.forEach((entry, i) => {
        const at = `cc[${i}]`;
        const o = w.rec(entry, at, "A copy recipient", ["email"], ["name"]);
        if (!o) return;
        w.email(o, "email", at);
        w.str(o, "name", at, 120);
      });
    }
  }
  if (w.has(doc, "form")) form(w, doc.form, Array.isArray(doc.signers) ? doc.signers.map((one) => (one && typeof one === "object" ? (one as Rec).id : undefined)) : []);
  if (w.has(doc, "whoMaySign") && doc.whoMaySign !== "person")
    w.say("whoMaySign", `People sign YesDoc agreements themselves; an agent can't sign for anyone. Leave "whoMaySign" out.`);

  if (w.has(doc, "parts")) {
    if (!Array.isArray(doc.parts) || doc.parts.length === 0 || doc.parts.length > 200)
      w.say("parts", `"parts" must be a list of 1 to 200 parts.`);
    else {
      doc.parts.forEach((p, i) => part(w, p, `parts[${i}]`));
      across(w, doc.parts);
    }
  }
  return w.problems;
}

const PLACE_KINDS = ["signature", "initials", "date", "name", "text", "check"];
const FILL_KINDS = ["text", "check"];

/** An uploaded form and who signs where on it. Whether the pages exist is
 * the host's check: it holds the file. */
function form(w: Walk, value: unknown, signers: unknown[]) {
  const f = w.rec(value, "form", `"form"`, ["pdf", "places"], ["name", "fills", "signedOnPaper"]);
  if (!f) return;
  if (w.has(f, "pdf") && (typeof f.pdf !== "string" || !/^[0-9a-f]{64}$/.test(f.pdf)))
    w.say("form.pdf", `"pdf" is the id the upload gave: 64 lowercase hex characters.`);
  w.str(f, "name", "form", 200);
  if (w.has(f, "fills")) {
    if (!Array.isArray(f.fills) || f.fills.length > 400) {
      w.say("form.fills", `"fills" must be a list of up to 400 filled fields.`);
    } else {
      f.fills.forEach((fill, i) => {
        const at = `form.fills[${i}]`;
        const o = w.rec(fill, at, "A fill", ["kind", "page", "x", "y", "w", "h"], ["text"]);
        if (!o) return;
        if (!FILL_KINDS.includes(o.kind as string)) {
          w.say(`${at}.kind`, `"kind" is one of ${FILL_KINDS.map((k) => `"${k}"`).join(", ")}.`);
        } else if (o.kind === "text") {
          if (!w.has(o, "text")) w.say(`${at}.text`, `A text fill needs "text".`);
          else w.str(o, "text", at, 500);
        }
        w.int(o, "page", at, 1, 1000);
        for (const k of ["x", "y", "w", "h"]) {
          const v = o[k];
          if (!isInt(v) || v < 0 || v > 20000) w.say(`${at}.${k}`, `"${k}" is a whole number of points from 0.`);
        }
        if (typeof o.w === "number" && o.w < 6) w.say(`${at}.w`, "A fill is at least 6 points wide.");
        if (typeof o.h === "number" && o.h < 6) w.say(`${at}.h`, "A fill is at least 6 points high.");
      });
    }
  }
  const onPaper = w.has(f, "signedOnPaper");
  if (onPaper && f.signedOnPaper !== true)
    w.say("form.signedOnPaper", `"signedOnPaper" is set by YesDoc when a business records a form signed in ink. Leave it out.`);
  if (!w.has(f, "places")) return;
  if (onPaper) {
    // Signed in ink already: there is nowhere left to sign.
    if (!Array.isArray(f.places) || f.places.length !== 0) w.say("form.places", `A form signed on paper has no places to sign: "places" is [].`);
    return;
  }
  if (!Array.isArray(f.places) || f.places.length === 0 || f.places.length > 400) {
    w.say("form.places", `"places" must be a list of 1 to 400 places, each { "signer", "kind", "page", "x", "y", "w", "h" }.`);
    return;
  }
  const signing = new Set<unknown>();
  const placeIds = new Set<string>();
  f.places.forEach((p, i) => {
    const at = `form.places[${i}]`;
    const o = w.rec(p, at, "A place", ["signer", "kind", "page", "x", "y", "w", "h"], ["id", "label", "required"]);
    if (!o) return;
    if (!signers.includes(o.signer)) w.say(`${at}.signer`, `"signer" must be the id of one of the signers.`);
    if (!PLACE_KINDS.includes(o.kind as string)) w.say(`${at}.kind`, `"kind" is one of ${PLACE_KINDS.map((k) => `"${k}"`).join(", ")}.`);
    else if (o.kind === "signature") signing.add(o.signer);
    w.id(o, at);
    if (typeof o.id === "string") {
      if (placeIds.has(o.id)) w.say(`${at}.id`, `Two form places use the id "${o.id}". Give each its own id.`);
      placeIds.add(o.id);
    }
    w.str(o, "label", at, 120);
    w.bool(o, "required", at);
    w.int(o, "page", at, 1, 1000);
    for (const k of ["x", "y", "w", "h"]) {
      const v = o[k];
      if (!isInt(v) || v < 0 || v > 20000) w.say(`${at}.${k}`, `"${k}" is a whole number of points from 0, as the upload's spots give it.`);
    }
    if (typeof o.w === "number" && o.w < 8) w.say(`${at}.w`, "A place is at least 8 points wide.");
    if (typeof o.h === "number" && o.h < 6) w.say(`${at}.h`, "A place is at least 6 points high.");
  });
  signers.forEach((id, i) => {
    if (typeof id === "string" && !signing.has(id)) w.say(`signers[${i}]`, `${id} has no place to sign on the form. Give them a place of kind "signature".`);
  });
}

/** Rules that span parts: ids are used once, and each group of choice lines
 * starts with one line picked at most. */
function across(w: Walk, parts: unknown[]) {
  const ids = new Map<string, string>();
  const claim = (id: unknown, at: string) => {
    if (typeof id !== "string" || !ID.test(id)) return;
    const first = ids.get(id);
    if (first) w.say(`${at}.id`, `The id "${id}" is already used at ${first}. Parts and lines share one set of ids, so give this one its own.`);
    else ids.set(id, at);
  };
  const groupOn = new Map<string, string>();
  const groupNames = new Map<string, string>();
  let most = 0;
  // What a "when" may point at: lines and questions above it.
  const linesAbove = new Set<string>();
  const questionsAbove = new Map<string, Set<string>>();
  const dateFields = new Set<string>();
  const dueFields: [string, string][] = [];
  parts.forEach((p, i) => {
    if (!isRec(p)) return;
    claim(p.id, `parts[${i}]`);
    const when = p.when;
    if (isRec(when)) {
      const at = `parts[${i}].when`;
      if (typeof when.line === "string" && ID.test(when.line) && !linesAbove.has(when.line))
        w.say(`${at}.line`, `"${when.line}" is not a line above this part. "when" can only point at a line that comes before it.`);
      if (typeof when.choice === "string" && ID.test(when.choice)) {
        const answers = questionsAbove.get(when.choice);
        if (!answers) w.say(`${at}.choice`, `"${when.choice}" is not a question above this part. "when" can only point at a question that comes before it.`);
        else if (typeof when.is === "string" && ID.test(when.is) && !answers.has(when.is))
          w.say(`${at}.is`, `"${when.is}" is not one of the answers to "${when.choice}": ${[...answers].join(", ")}.`);
      }
    }
    if (p.kind === "schedule" && Array.isArray(p.steps))
      p.steps.forEach((step, j) => {
        if (!isRec(step)) return;
        claim(step.id, `parts[${i}].steps[${j}]`);
        if (isRec(step.due) && typeof step.due.field === "string" && ID.test(step.due.field)) dueFields.push([step.due.field, `parts[${i}].steps[${j}].due.field`]);
      });
    if (p.kind === "ladder") {
      if (Array.isArray(p.rungs)) p.rungs.forEach((rung, j) => isRec(rung) && claim(rung.id, `parts[${i}].rungs[${j}]`));
      if (typeof p.from === "string" && ID.test(p.from)) dueFields.push([p.from, `parts[${i}].from`]);
    }
    if (p.kind === "term" && isRec(p.starts) && typeof p.starts.field === "string" && ID.test(p.starts.field)) dueFields.push([p.starts.field, `parts[${i}].starts.field`]);
    if (p.kind === "field" && p.type === "date" && typeof p.id === "string") dateFields.add(p.id);
    if (p.kind === "choice" && typeof p.id === "string" && Array.isArray(p.options))
      questionsAbove.set(p.id, new Set(p.options.flatMap((o) => (isRec(o) && typeof o.id === "string" ? [o.id] : []))));
    if (p.kind !== "lines" || !Array.isArray(p.items)) return;
    p.items.forEach((it, j) => {
      if (!isRec(it)) return;
      const at = `parts[${i}].items[${j}]`;
      claim(it.id, at);
      if (typeof it.id === "string") linesAbove.add(it.id);
      const qty = isRec(it.qtyRange) && isInt(it.qtyRange.max) ? it.qtyRange.max : it.qty;
      if (isInt(qty) && isInt(it.unitCents) && most <= MOST_CENTS) {
        most += Math.abs(qty * it.unitCents);
        if (most > MOST_CENTS) w.say(at, `The lines come to more than an agreement can hold. Check the quantity and the price of this one.`);
      }
      // "Package" and "package " would quietly become two questions, each with one answer.
      if (it.kind === "choice" && typeof it.group === "string") {
        const plain = it.group.trim().replace(/\s+/g, " ").toLowerCase();
        const named = groupNames.get(plain);
        if (named === undefined) groupNames.set(plain, it.group);
        else if (named !== it.group) w.say(`${at}.group`, `The groups "${named}" and "${it.group}" differ only in capitals or spaces, so the client would have to pick from each. Give both the same name.`);
      }
      if (it.kind === "choice" && typeof it.group === "string" && it.on === true) {
        const first = groupOn.get(it.group);
        if (first) w.say(`${at}.on`, `The group "${it.group}" already starts with ${first} picked. Only one line of a group can have "on": true.`);
        else groupOn.set(it.group, at);
      }
    });
  });
  monthly(w, parts);
  for (const [field, at] of dueFields)
    if (!dateFields.has(field)) w.say(at, `"${field}" is not a date field in this document. Dates can only count from a field of "type": "date".`);
}

/** A monthly payment takes its months from the term and its amount from the
 * lines priced by the month. The three have to agree, or the total the client
 * signs and the payments they are asked for would not. */
function monthly(w: Walk, parts: unknown[]) {
  const all = parts.map((part, i) => ({ part, at: `parts[${i}]` })).filter((one): one is { part: Rec; at: string } => isRec(one.part));
  const steps = all.flatMap(({ part, at }) => (part.kind === "schedule" && Array.isArray(part.steps) ? part.steps.map((step, j) => ({ step, at: `${at}.steps[${j}]` })) : []))
    .filter((one): one is { step: Rec; at: string } => isRec(one.step));
  const [repeat, ...more] = steps.filter(({ step }) => step.every === "month");
  if (!repeat) return;
  for (const { at } of more) w.say(`${at}.every`, `One step already repeats at ${repeat.at}. It covers every line priced by the month.`);
  for (const { step, at } of steps) if (w.has(step, "percent")) w.say(`${at}.percent`, `Beside a monthly payment, give this step "cents" or "rest": true. A percent would count the monthly lines twice.`);
  const id = String(repeat.step.id);
  if (id.length > 58) w.say(`${repeat.at}.id`, `Keep the id of a monthly payment to 58 characters. Each month adds its number to it.`);
  for (const { step, at } of steps)
    if (step !== repeat.step && typeof step.id === "string" && step.id.startsWith(`${id}.`)) w.say(`${at}.id`, `Ids that start with "${id}." are kept for the months of that payment. Use another.`);
  const terms = all.filter(({ part }) => part.kind === "term");
  const term = terms[0]?.part;
  if (terms.length !== 1 || !term || w.has(term, "when")) {
    w.say(`${repeat.at}.every`, `A monthly payment runs as long as the agreement does. Give the document one "term" part, with no "when".`);
    return;
  }
  const items = all.flatMap(({ part, at }) => (part.kind === "lines" && Array.isArray(part.items) ? part.items.map((item, j) => ({ item, at: `${at}.items[${j}]` })) : []))
    .filter((one): one is { item: Rec; at: string } => isRec(one.item));
  if (!items.length) {
    if (!w.has(repeat.step, "cents")) w.say(repeat.at, `This document has no lines, so give the monthly payment its amount in "cents".`);
    return;
  }
  if (w.has(repeat.step, "cents")) w.say(`${repeat.at}.cents`, `Leave "cents" out: the payment comes to the lines priced by the month, with tax.`);
  const priced = items.filter(({ item }) => byMonth(item));
  if (!priced.length) w.say(repeat.at, `A monthly payment needs a line priced by the month: "unit": "month", "qty": ${isInt(term.months) ? term.months : "the months in the term"}, and the price of one month in "unitCents".`);
  for (const { item, at } of priced)
    if (isInt(term.months) && (item.qty !== term.months || w.has(item, "qtyRange")))
      w.say(`${at}.qty`, `A line priced by the month covers the whole term, so its "qty" is ${term.months}, with no "qtyRange". For more than one a month, raise "unitCents".`);
}

export function isDoc(value: unknown): value is Doc {
  return check(value).length === 0;
}

const items = (doc: Doc): Item[] => doc.parts.flatMap((p) => (p.kind === "lines" ? p.items : []));
const partsOf = <K extends Part["kind"]>(doc: Doc, kind: K) =>
  doc.parts.filter((p): p is Extract<Part, { kind: K }> => p.kind === kind);

/** Checks what a reader changed against what the sender allowed. `doc` must
 * already have passed `check`. With `complete`, it also lists what is still
 * to be answered before the document can be frozen for signing. */
export function checkAnswers(doc: Doc, value: unknown, opts: { complete?: boolean } = {}): Problem[] {
  const w = new Walk();
  const keys = ["on", "group", "qty", "choice", "field", "ack"];
  const a = w.rec(value ?? {}, "", "The answers", [], keys) as Answers | undefined;
  if (!a) return w.problems;
  for (const k of keys)
    if (w.has(a as Rec, k) && !isRec((a as Rec)[k])) {
      w.say(k, `"${k}" must be an object keyed by id.`);
      return w.problems;
    }

  const byId = new Map(items(doc).map((it) => [it.id, it]));
  const groups = new Map<string, Item[]>();
  for (const it of byId.values())
    if (it.kind === "choice") groups.set(it.group!, [...(groups.get(it.group!) ?? []), it]);

  for (const [id, v] of Object.entries(a.on ?? {})) {
    const it = byId.get(id);
    const kind = it?.kind ?? "fixed";
    if (!it) w.say(`on.${id}`, `There is no line "${id}".`);
    else if (typeof v !== "boolean") w.say(`on.${id}`, `Use true or false.`);
    else if (kind === "choice") w.say(`on.${id}`, `"${id}" is one of a group. Pick it with "group": { "${it.group}": "${id}" }.`);
    else if (kind === "fixed" && v === false) w.say(`on.${id}`, `"${id}" cannot be taken off.`);
  }
  for (const [group, v] of Object.entries(a.group ?? {})) {
    const lines = groups.get(group);
    if (!lines) w.say(`group.${group}`, `There is no group "${group}".`);
    else if (!lines.some((it) => it.id === v))
      w.say(`group.${group}`, `Pick one of: ${lines.map((it) => it.id).join(", ")}.`);
  }
  for (const [id, v] of Object.entries(a.qty ?? {})) {
    const it = byId.get(id);
    if (!it) w.say(`qty.${id}`, `There is no line "${id}".`);
    else if (!it.qtyRange) w.say(`qty.${id}`, `The quantity of "${id}" is set by the sender.`);
    else if (!isInt(v) || v < it.qtyRange.min || v > it.qtyRange.max)
      w.say(`qty.${id}`, `The quantity must be a whole number from ${it.qtyRange.min} to ${it.qtyRange.max}.`);
  }

  const choices = new Map(partsOf(doc, "choice").map((p) => [p.id, p]));
  for (const [id, v] of Object.entries(a.choice ?? {})) {
    const p = choices.get(id);
    if (!p) w.say(`choice.${id}`, `There is no choice "${id}".`);
    else if (!p.options.some((o) => o.id === v)) w.say(`choice.${id}`, `Pick one of: ${p.options.map((o) => o.id).join(", ")}.`);
  }
  const fields = new Map(partsOf(doc, "field").map((p) => [p.id, p]));
  for (const [id, v] of Object.entries(a.field ?? {})) {
    const p = fields.get(id);
    if (!p) w.say(`field.${id}`, `There is no field "${id}".`);
    else if (p.type === "text") {
      const max = p.maxLength ?? 2000;
      if (typeof v !== "string") w.say(`field.${id}`, `Write this in as text.`);
      else if (v.length > max) w.say(`field.${id}`, `Keep this to ${max} characters or fewer.`);
    } else if (p.type === "number") {
      if (!isInt(v) || (p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max))
        w.say(`field.${id}`, `This must be a whole number${p.min !== undefined ? ` of ${p.min} or more` : ""}${p.max !== undefined ? `${p.min !== undefined ? " and" : " of"} ${p.max} or less` : ""}.`);
    } else if (!realDate(v) || (p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max))
      w.say(`field.${id}`, `This must be a date written as YYYY-MM-DD${p.min ? `, on or after ${p.min}` : ""}${p.max ? `, on or before ${p.max}` : ""}.`);
  }
  const acks = new Map(partsOf(doc, "acknowledge").map((p) => [p.id, p]));
  for (const [id, v] of Object.entries(a.ack ?? {})) {
    if (!acks.has(id)) w.say(`ack.${id}`, `There is nothing to acknowledge called "${id}".`);
    else if (typeof v !== "boolean") w.say(`ack.${id}`, `Use true or false.`);
  }

  if (opts.complete) {
    const away = hidden(doc, a);
    for (const id of away) {
      choices.delete(id);
      fields.delete(id);
      acks.delete(id);
    }
    for (const p of choices.values())
      if (p.picked === undefined && a.choice?.[p.id] === undefined) w.say(`choice.${p.id}`, `Still to answer: ${p.ask}`);
    for (const p of fields.values()) {
      const v = a.field?.[p.id];
      if (p.required !== false && (v === undefined || (typeof v === "string" && v.trim() === "")))
        w.say(`field.${p.id}`, `Still to fill in: ${p.ask}`);
    }
    for (const p of acks.values()) if (a.ack?.[p.id] !== true) w.say(`ack.${p.id}`, `Still to tick: ${p.text}`);
  }
  return w.problems;
}
