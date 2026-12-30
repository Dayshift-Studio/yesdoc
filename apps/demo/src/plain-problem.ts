// What is wrong with a document is written for whoever is editing its data:
// it names fields and paths. The person reading a page has neither, so the
// same problem is said here in the words they see on the agreement.

import type { Problem } from "@yesdoc/schema";

type Named = { parts?: unknown[]; signers?: unknown };

/** What each kind of part is, to someone reading the agreement. */
const KINDS: Record<string, string> = { lines: "The price list", schedule: "The payment schedule", text: "A paragraph", heading: "A heading", notice: "A notice", choice: "A question for the client", field: "A box for the client to fill in", acknowledge: "A statement for the client to tick", ladder: "The refund steps", term: "The length of the agreement" };

const TOP: Record<string, string> = {
  title: "Give the agreement a title.",
  from: "Add your business name.",
  to: "Add the client's name.",
  date: "Set the agreement's date.",
  currency: "Choose the currency, such as CAD or USD.",
  tax: "Check the tax rate.",
  signers: "Add who signs, with their name and email.",
  cc: "Check the email of each person who gets a copy.",
  parts: "Describe the work and the price.",
  expiresAt: "Check the signing deadline.",
  timeZone: "Check the time zone.",
};

/** Words that only mean something to whoever writes the data. */
const CODE = /"\w+":|"(?:qty|unitCents|qtyRange|cents|bps|bpsHundredths|kind|group|due|when|percent|rest|every|items|steps|rungs|options|picked|min|max|parts|text|ask|before|months|id)"|unitCents|qtyRange|\bparts\[|canonical JSON/;

const short = (text: string) => (text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text);

/** What the part or line a problem is about says, so the person can find it. */
function placeOf(at: string, doc: Named): string | undefined {
  const parts = Array.isArray(doc.parts) ? doc.parts : [];
  const known = (value: unknown) => {
    const one = value as Record<string, unknown> | undefined;
    const said = one?.text ?? one?.ask ?? one?.title;
    return typeof said === "string" && said.trim() ? `"${short(said.trim())}"` : undefined;
  };
  const all = parts.flatMap((part) => {
    const one = part as Record<string, unknown>;
    return [part, ...[one?.items, one?.steps, one?.options].flatMap((inside) => (Array.isArray(inside) ? inside : []))];
  });
  const inside = /(?:^parts\[(\d+)\]|^([^.[]+))(?:\.(items|steps|options)\[(\d+)\])?/.exec(at);
  if (!inside) return undefined;
  const part = (inside[1] !== undefined ? parts[Number(inside[1])] : all.find((one) => (one as { id?: unknown })?.id === inside[2])) as Record<string, unknown> | undefined;
  const list = inside[3] ? part?.[inside[3]] : undefined;
  return (Array.isArray(list) ? known(list[Number(inside[4])]) : undefined) ?? known(part);
}

/** What sort of part a problem is in. */
function kindName(at: string, doc: Named): string {
  const top = at.split(/[.[]/, 1)[0]!;
  const i = /^parts\[(\d+)\]/.exec(at)?.[1];
  const parts = (Array.isArray(doc.parts) ? doc.parts : []) as ({ id?: unknown; kind?: unknown } | undefined)[];
  return String((i !== undefined ? parts[Number(i)] : parts.find((one) => one?.id === top))?.kind);
}

/** One problem, for the person the page is for. */
export function plainProblem({ at, problem }: Problem, doc: Named = {}): string {
  if (at === "(document)") {
    const gone = /missing "(\w+)"/.exec(problem)?.[1];
    if (gone && TOP[gone]) return TOP[gone];
  }
  if (/canonical JSON/.test(problem)) return "One of the numbers is too large or isn't a whole number. Check the quantities and prices.";
  const said = problem
    .replace(/ ?"rest": true on the last payment makes it whatever is left\./, " The last payment can be whatever is left of the total.")
    .replace(/ ?If that isn't meant, add a payment with "rest": true\./, " If that isn't meant, add a payment for what is left.")
    .replace(/ Set each line's unitCents\./, " Set a price for each line.")
    .replace(/ Set its unitCents, or make it a part of the text\./, " Give it a price, or make it part of the wording.")
    .replace(/^Has a gap \("…"\) still to fill in\. Set the missing number or words\.$/, "There is a gap still to fill in, marked with \"…\".");
  const top = at.split(/[.[]/, 1)[0]!;
  const signer = /^signers\[(\d+)\]\.email$/.exec(at);
  if (signer) {
    const given = Array.isArray(doc.signers) ? (doc.signers[Number(signer[1])] as { email?: unknown } | undefined)?.email : undefined;
    return typeof given === "string" && given.trim() ? `Check the signer's email address: "${short(given.trim())}" isn't complete.` : "Add the signer's email address.";
  }
  if (/^signers\[\d+\]\.name$/.test(at)) return "Add the signer's name.";
  if (/^cc\[\d+\]\.email$/.test(at)) return TOP.cc!;
  if (/^(from|to)\.email$/.test(at)) return `Check ${top === "from" ? "your" : "the client's"} email address.`;
  // A character the PDF's font lacks, or words that don't fit: already in plain words, from the form itself.
  if (/^form\.fills\[\d+\]/.test(at)) return said;
  const place = TOP[top] && top !== "parts" ? undefined : placeOf(at, doc);
  // A part written with the wrong fields has nothing on the page to check: it has to be finished.
  if (KINDS[kindName(at, doc)] && / has no key | is missing "| must be an object | must be a list/.test(problem)) return `${KINDS[kindName(at, doc)]}${place ? ` (${place})` : ""} isn't finished.`;
  if (!CODE.test(said)) return place && !said.includes(place) && (/^(There is|Nothing here|An optional)/.test(said)) ? `${place}: ${said}` : said;
  if (TOP[top] && top !== "parts") return TOP[top];
  const what = /\.qty(Range)?\b/.test(at) ? "Check the quantity" : /unitCents|\.cents|percent/.test(at) ? "Check the amount" : /\.due|\.date|\.min$|\.max$/.test(at) ? "Check the date or limit" : undefined;
  if (!what) return `${KINDS[kindName(at, doc)] ?? "Part of the agreement"}${place ? ` (${place})` : ""} needs another look.`;
  return `${what}${place ? ` for ${place}` : ""}.`;
}

export const plainProblems = (problems: readonly Problem[], doc?: Named): string[] => [...new Set(problems.map((one) => plainProblem(one, doc)))];
