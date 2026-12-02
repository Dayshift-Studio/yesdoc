// The word-for-word rule. A template made from an agreement the business
// already uses must carry that agreement's wording over exactly. Turning it
// into a template may only add structure: blanks, choices, fields, prices.
//
// This is checked by comparing text, never by asking the model that did the
// conversion. Three things come out:
//
//   notInSource  wording in a text, notice or statement to tick that the
//                agreement does not contain. A conversion with any of these
//                is refused.
//   added        questions, labels and line descriptions the agreement does
//                not contain. Allowed (that is the conversion's job), and
//                shown to the person as added.
//   leftOut      runs of the agreement that ended up nowhere in the
//                template. Shown to the person: a signature line is meant to
//                go, a dropped clause is not.
//
// Only spacing, quote marks and dash styles are ignored when comparing.

/** `{{blank}}` in a template's wording. */
export const BLANK = /\{\{\s*([A-Za-z][A-Za-z0-9_.]*)\s*\}\}/g;

export type Said = { at: string; text: string };

export type Wording = {
  notInSource: Said[];
  added: Said[];
  leftOut: string[];
  /** How many of the agreement's words are in the template, of how many. */
  carriedWords: number;
  sourceWords: number;
};

const WORD = /[\p{L}\p{N}]+/gu;
const WORDY = /[\p{L}\p{N}]/u;
const MAX_LISTED = 50;
/** A run of the agreement shorter than this is not worth a line: a stray "and", a page number. */
const LEFT_OUT_WORDS = 4;

/** Text as it is compared: one space between words, plain quotes and dashes. */
export function plain(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const short = (text: string, max = 300) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Every string of a template's parts, with where it is and whether it is the agreement's wording. */
function strings(body: Record<string, unknown>): (Said & { wording: boolean })[] {
  const out: (Said & { wording: boolean })[] = [];
  const say = (at: string, text: unknown, wording: boolean) => {
    if (typeof text === "string" && text.trim()) out.push({ at, text, wording });
  };
  say("title", body.title, false);
  const parts = Array.isArray(body.parts) ? body.parts : [];
  for (const [k, value] of parts.entries()) {
    if (!value || typeof value !== "object") continue;
    const part = value as Record<string, unknown>;
    const at = typeof part.id === "string" ? `parts.${part.id}` : `parts[${k}]`;
    switch (part.kind) {
      case "text":
      case "notice":
      case "acknowledge":
        say(at, part.text, true);
        break;
      case "heading":
        say(at, part.text, false);
        break;
      case "schedule":
        say(`${at}.title`, part.title, false);
        for (const step of Array.isArray(part.steps) ? part.steps : []) if (step && typeof step === "object") say(`${at}.${String((step as Record<string, unknown>).id)}`, (step as Record<string, unknown>).text, true);
        break;
      case "lines":
        say(`${at}.title`, part.title, false);
        for (const item of Array.isArray(part.items) ? part.items : [])
          if (item && typeof item === "object") say(`${at}.${String((item as { id?: unknown }).id ?? "item")}`, (item as { text?: unknown }).text, false);
        break;
      case "choice":
        say(`${at}.ask`, part.ask, false);
        for (const option of Array.isArray(part.options) ? part.options : [])
          if (option && typeof option === "object") say(`${at}.${String((option as { id?: unknown }).id ?? "option")}`, (option as { text?: unknown }).text, false);
        break;
      case "field":
        say(`${at}.ask`, part.ask, false);
        break;
    }
  }
  return out;
}

/** Compares a template's wording with the agreement it was made from. */
export function checkWording(body: Record<string, unknown>, sourceText: string): Wording {
  const source = plain(sourceText);
  const covered = new Uint8Array(source.length);

  /** Where a piece sits in the agreement as whole words: an occurrence not yet used if there is one. */
  const find = (piece: string): number => {
    let first = -1;
    for (let at = source.indexOf(piece); at !== -1; at = source.indexOf(piece, at + 1)) {
      const before = source[at - 1];
      const after = source[at + piece.length];
      if ((before && WORDY.test(before) && WORDY.test(piece[0]!)) || (after && WORDY.test(after) && WORDY.test(piece.at(-1)!))) continue;
      if (first === -1) first = at;
      if (!covered[at]) return at;
    }
    return first;
  };

  const notInSource: Said[] = [];
  const added: Said[] = [];
  for (const { at, text, wording } of strings(body)) {
    // Paragraphs are compared one at a time, and a blank splits a paragraph into the pieces around it.
    for (const line of text.split(/\n+/)) {
      for (const raw of line.split(new RegExp(BLANK.source, "g")).filter((_, k) => k % 2 === 0)) {
        const piece = plain(raw);
        if (!WORDY.test(piece)) continue;
        const found = find(piece);
        if (found === -1) (wording ? notInSource : added).push({ at, text: short(piece) });
        else covered.fill(1, found, found + piece.length);
      }
    }
  }

  const leftOut: string[] = [];
  let sourceWords = 0;
  let carriedWords = 0;
  let run: { from: number; to: number; words: number } | undefined;
  const close = () => {
    if (run && run.words >= LEFT_OUT_WORDS && leftOut.length < MAX_LISTED) leftOut.push(short(source.slice(run.from, run.to)));
    run = undefined;
  };
  for (const word of source.matchAll(WORD)) {
    sourceWords += 1;
    if (covered[word.index]) {
      carriedWords += 1;
      close();
    } else if (run) {
      run.to = word.index + word[0].length;
      run.words += 1;
    } else run = { from: word.index, to: word.index + word[0].length, words: 1 };
  }
  close();

  return { notInSource: notInSource.slice(0, MAX_LISTED), added: added.slice(0, MAX_LISTED), leftOut, carriedWords, sourceWords };
}
