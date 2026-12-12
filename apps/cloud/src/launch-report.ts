// Operator-only, no public analytics endpoint. Collapse each invitation series
// into one document. Missing historical delivery evidence stays unknown.
import { fingerprint, fold, sha256, type Doc, type FrozenDoc, type LogLine, type Store } from "@yesdoc/core";
import { verifyPdf } from "@yesdoc/verify";
import type { DocIndex } from "@yesdoc/demo/src/docs.ts";
import { OWNER } from "@yesdoc/demo/src/accounts.ts";

const windowMs = 30 * 86_400_000;

export function retention(sends: Map<string, number[]>, now: number) {
  let mature = 0,
    repeat = 0,
    earlyRepeat = 0;
  for (const times of sends.values()) {
    const [first, second] = [...times].sort((a, b) => a - b);
    const repeats = second !== undefined && second - first! <= windowMs;
    if (now - first! >= windowMs) {
      mature++;
      if (repeats) repeat++;
    } else if (repeats) earlyRepeat++;
  }
  return {
    businesses: sends.size,
    full30Days: mature,
    repeatedWithin30Days: repeat,
    repeatRate: mature ? repeat / mature : null,
    stillObserving: sends.size - mature,
    earlyRepeat,
  };
}

async function verifiedBlob(store: Store, hash: string) {
  const bytes = await store.getBlob(hash);
  if (!bytes || sha256(bytes) !== hash) throw Error("Missing or altered file");
  return bytes;
}

async function version(store: Store, id: string, n: number, expected: unknown) {
  const record = await store.getVersion(id, n);
  if (!record || record.fingerprint !== expected) throw Error("Missing version");
  const frozen = JSON.parse(record.bytes) as FrozenDoc;
  if (fingerprint(frozen) !== expected) throw Error("Wrong fingerprint");
  return frozen;
}

// Check each historical revision, even a superseded one. Never require a
// signing credential or attempt to reseal a restored customer's document.
export async function verifyArchive(store: Store, id: string, lines: LogLine[]) {
  fold(id, lines);
  let versions = 0,
    sealed = 0;
  for (const line of lines) {
    const data = line.data;
    if (line.docId !== id) throw Error("Wrong log");
    for (const name of ["draft", "mark", "pdf", "wanted"]) {
      const hash = data[name];
      if (typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash)) await verifiedBlob(store, hash);
    }
    if (line.kind === "frozen") {
      const frozen = await version(store, id, Number(data.n), data.fingerprint);
      if (frozen.form) await verifiedBlob(store, frozen.form.pdf);
      versions++;
    }
    if (typeof data.sealed === "string") {
      const bytes = await verifiedBlob(store, data.sealed);
      const seal = await store.findSealByHash(data.sealed);
      if (seal?.docId !== id || (await verifyPdf(bytes)).status !== "intact") throw Error("Unverified seal");
      sealed++;
    }
  }
  return { versions, sealed };
}

export async function launchReport(store: Store, docs: DocIndex, now: number, restore = false) {
  const ids = [...new Set(await docs.list(1001))];
  if (ids.length > 1000) throw Error("Pilot report size limit exceeded");
  const sends = new Map<string, number[]>();
  const audit = { versions: 0, sealed: 0 };
  const activity = {
    indexed: ids.length,
    externalInvites: 0,
    needsRetry: 0,
    signed: 0,
    asked: 0,
    changeProposed: 0,
    changeSigned: 0,
    offeredExtras: 0,
    selectedExtras: 0,
    returnedAfterSigning: 0,
    unassignedInvites: 0,
  };
  for (const id of ids) {
    const delivery = await docs.delivery(id);
    if (!delivery && !restore) continue;
    const lines = await store.readLog(id);
    if (restore) {
      const checked = await verifyArchive(store, id, lines);
      audit.versions += checked.versions;
      audit.sealed += checked.sealed;
    }
    const state = fold(id, lines);
    if (delivery?.rev === state.rev && delivery.failed.length && state.status !== "signed") activity.needsRetry++;
    if (!delivery?.acceptedAt) continue;
    const sent = Date.parse(delivery.acceptedAt);
    if (!Number.isFinite(sent) || sent > now) throw Error("Check clock and send dates");
    activity.externalInvites++;
    const owner = await docs.ownerOf(id);
    if (!owner || owner === OWNER) activity.unassignedInvites++;
    else {
      const values = sends.get(owner) ?? [];
      values.push(sent);
      sends.set(owner, values);
    }
    if (state.asks.length) activity.asked++;
    if (state.changes) activity.changeProposed++;
    if (state.nodes.some((n) => n.kind === "change")) activity.changeSigned++;
    if (!state.signed) continue;
    activity.signed++;
    if (delivery.returned) activity.returnedAfterSigning++;
    const signed = await version(store, id, state.signed.n, state.signed.fingerprint);
    const doc = JSON.parse(new TextDecoder().decode(await verifiedBlob(store, state.signed.draft))) as Doc;
    const offered = new Set(doc.parts?.flatMap((p) => (p.kind === "lines" ? p.items.filter((i) => i.kind === "optional").map((i) => i.id) : [])));
    const shown = signed.parts.filter((p) => p.kind === "lines");
    if (shown.some((p) => [...p.lines, ...p.left].some((item) => offered.has(item.id)))) activity.offeredExtras++;
    if (shown.some((p) => p.lines.some((item) => offered.has(item.id)))) activity.selectedExtras++;
  }
  if (restore && (!ids.length || !audit.sealed)) throw Error("Recovery check requires a known sealed sample");
  return { activity, retention: retention(sends, now), ...(restore ? { audit } : {}) };
}
