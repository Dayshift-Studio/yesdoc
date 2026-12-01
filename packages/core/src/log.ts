// The hash-chained log. Each line holds the hash of the line before, so
// changing or dropping any line breaks every hash after it. The head (the
// newest line's hash) is printed on each signature page, which anchors the
// log: a host can't quietly rewrite history that a signed PDF already names.

import { fingerprint } from "./canonical.ts";
import { GENESIS, LogConflict, type LogLine, type Store } from "./store.ts";

export type LogEntry = {
  kind: string;
  /** Plain data: strings, whole numbers, booleans, null, arrays and objects. */
  data?: Record<string, unknown>;
  at?: Date;
};

/** The hash of a line: SHA-256 of its canonical JSON without the hash itself. */
export function lineHash(line: Omit<LogLine, "hash">): string {
  const { docId, seq, at, kind, data, prev } = line;
  return fingerprint({ docId, seq, at, kind, data, prev });
}

/** Builds the line that follows `head` (undefined for an empty log). */
export function nextLine(docId: string, head: LogLine | undefined, entry: LogEntry): LogLine {
  const line = {
    docId,
    seq: (head?.seq ?? 0) + 1,
    at: (entry.at ?? new Date()).toISOString(),
    kind: entry.kind,
    data: entry.data ?? {},
    prev: head?.hash ?? GENESIS,
  };
  return { ...line, hash: lineHash(line) };
}

/** Appends one line on top of the current head. If another writer moved the
 * head in between, the store refuses and this throws LogConflict; the caller
 * decides whether its event still makes sense on the new head. */
export async function appendLog(store: Store, docId: string, entry: LogEntry): Promise<LogLine> {
  const head = await store.logHead(docId);
  const line = nextLine(docId, head, entry);
  await store.appendEvent(docId, line, head?.hash ?? GENESIS);
  return line;
}

export type LogCheck = { ok: true; head: string; length: number } | { ok: false; seq: number; problem: string };

/** Checks a whole log, oldest first: numbering, links and hashes. */
export function checkLog(lines: LogLine[]): LogCheck {
  let prev = GENESIS;
  for (const [i, line] of lines.entries()) {
    const seq = i + 1;
    if (line.seq !== seq) return { ok: false, seq, problem: `line ${seq} is numbered ${line.seq}` };
    if (line.docId !== lines[0]!.docId) return { ok: false, seq, problem: "line belongs to another document" };
    if (line.prev !== prev) return { ok: false, seq, problem: "line does not follow the one before" };
    if (lineHash(line) !== line.hash) return { ok: false, seq, problem: "line was changed after it was written" };
    prev = line.hash;
  }
  return { ok: true, head: prev, length: lines.length };
}

export { GENESIS, LogConflict };
