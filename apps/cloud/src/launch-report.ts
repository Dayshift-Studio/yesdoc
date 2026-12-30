// Operator-only, no public analytics endpoint. Collapse each invitation series
// into one document. Missing historical delivery evidence stays unknown.
import { fingerprint, fold, sha256, SqliteStore, type Doc, type FrozenDoc, type LogLine, type Store } from "@yesdoc/core";
import { verifyPdf } from "@yesdoc/verify";
import { copyHistory } from "@yesdoc/demo/src/copy-delivery.ts";
import { indexedDocs, type DocIndex } from "@yesdoc/demo/src/docs.ts";
import { normalEmail, OWNER } from "@yesdoc/demo/src/accounts.ts";
import { pilotEntries } from "@yesdoc/demo/src/pilot.ts";
import { ConvexStore } from "./convex-store.ts";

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
  const signed = new Map<string, number>();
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
      if (seal?.docId !== id || (data.n !== undefined && seal.n !== data.n) ||
          (await verifyPdf(bytes)).status !== "intact") throw Error("Unverified seal");
      if (line.kind === "signed") signed.set(data.sealed, seal.n);
      sealed++;
    }
  }
  // Deliveries are a separate chain of references, never additional seals.
  for (const { data } of await copyHistory(store, id)) {
    if (typeof data.sealed !== "string" || typeof data.n !== "number" || signed.get(data.sealed) !== data.n)
      throw Error("Signed copy does not match its agreement and version");
  }
  return { versions, sealed };
}

// Only inspect first-group accounts without an indexed job. Prefer the
// latest waiting review over a draft, which can be empty or dismissed.
function beforeFirstJob(store: Store) {
  if (store instanceof ConvexStore) {
    const proposals = store.proposals();
    const drafts = store.drafts();
    return async (owner: string, joined: number) => {
      const [latest] = await proposals.waiting(1, owner);
      if (latest && Date.parse(latest.at) >= joined) return "review";
      // The Convex count uses a strict cutoff. Include the signup millisecond.
      if (await drafts.countSince(owner, new Date(joined - 1).toISOString())) return "draft";
    };
  }
  if (!(store instanceof SqliteStore)) return;
  // The regular SQLite adapters initialize their tables. Keep this path
  // read-only and report unavailable on archives predating either index.
  for (const table of ["host_drafts", "host_proposals"])
    if (!store.db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === "owner")) return;
  const review = store.db.prepare("SELECT 1 FROM host_proposals WHERE owner = ? AND status = 'waiting' AND created_at >= ? LIMIT 1");
  const draft = store.db.prepare("SELECT 1 FROM host_drafts WHERE owner = ? AND created_at >= ? LIMIT 1");
  return async (owner: string, joined: number) => {
    const since = new Date(joined).toISOString();
    if (review.get(owner, since)) return "review";
    if (draft.get(owner, since)) return "draft";
  };
}

function externalSignature(signed: FrozenDoc) {
  const sender = normalEmail(signed.from.email ?? "");
  return !signed.form?.signedOnPaper && Boolean(sender) && signed.signers.some((person) => normalEmail(person.email) !== sender);
}

export async function launchReport(store: Store, docs: DocIndex, now: number, restore = false) {
  // Count first-group accounts, including those with no observed send.
  // The register and delivery timestamps never leave this process.
  const empty = { indexed: false, sends: 0, quick: false, frozen: false, code: false, signed: false, noInvite: false };
  const pilots = new Map<string, typeof empty & { joined: number }>();
  let waitlisted = 0;
  for (const entry of await pilotEntries(store)) {
    const joined = Date.parse(entry.at);
    if (!Number.isFinite(joined) || joined > now) throw Error("Check clock and pilot dates");
    if (entry.status === "waitlist") waitlisted++;
    else pilots.set(entry.account, { joined, ...empty });
  }
  const sends = new Map<string, number[]>();
  const audit = { versions: 0, sealed: 0 };
  const activity = {
    indexed: 0,
    withoutDeliveryRecord: 0,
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
  for await (const { docId: id, owner, delivery } of indexedDocs(docs)) {
    activity.indexed++;
    if (!delivery) activity.withoutDeliveryRecord++;
    const pilot = owner && owner !== OWNER ? pilots.get(owner) : undefined;
    if (pilot) pilot.indexed = true;
    if (!delivery && !restore && !pilot) continue;
    const lines = await store.readLog(id);
    if (restore) {
      const checked = await verifyArchive(store, id, lines);
      audit.versions += checked.versions;
      audit.sealed += checked.sealed;
    }
    const state = fold(id, lines);
    if (delivery?.rev === state.rev && delivery.failed.length && state.status !== "signed") activity.needsRetry++;
    if (!delivery?.acceptedAt) {
      // A client can sign a manually shared link. Missing provider metadata
      // cannot establish how it reached them. Require a new post-join job.
      if (pilot && !pilot.noInvite && state.signed) {
        const created = Date.parse(lines[0]!.at);
        const signedAt = Date.parse(state.signed.at);
        if (created >= pilot.joined && signedAt >= created && signedAt <= now &&
            externalSignature(await version(store, id, state.signed.n, state.signed.fingerprint))) pilot.noInvite = true;
      }
      continue;
    }
    const sent = Date.parse(delivery.acceptedAt);
    if (!Number.isFinite(sent) || sent > now) throw Error("Check clock and send dates");
    activity.externalInvites++;
    // acceptedAt is the first external provider acceptance per document.
    // Retrying a send or requesting a change cannot count as a second job.
    if (pilot && sent >= pilot.joined) {
      pilot.sends++;
      pilot.quick ||= sent - pilot.joined <= 5 * 60_000;
      // Historical document milestones, including superseded versions.
      // A code request is logged before dispatch, which can still fail.
      for (const line of lines) {
        if (line.kind !== "frozen" && line.kind !== "code.sent") continue;
        const at = Date.parse(line.at);
        if (at >= sent && at <= now) {
          if (line.kind === "frozen") pilot.frozen = true;
          else pilot.code = true;
        }
      }
    }
    if (!owner || owner === OWNER) activity.unassignedInvites++;
    else {
      // Retention depends only on the two earliest distinct jobs. Delivery
      // order can differ from document creation order, even between pages.
      const firstTwo = [...(sends.get(owner) ?? []), sent].sort((a, b) => a - b).slice(0, 2);
      sends.set(owner, firstTwo);
    }
    if (state.asks.length) activity.asked++;
    if (state.changes) activity.changeProposed++;
    if (state.nodes.some((n) => n.kind === "change")) activity.changeSigned++;
    if (!state.signed) continue;
    activity.signed++;
    if (delivery.returned) activity.returnedAfterSigning++;
    const signed = await version(store, id, state.signed.n, state.signed.fingerprint);
    // A revision can replace the original external recipient with the sender.
    const signedAt = Date.parse(state.signed.at);
    if (pilot && sent >= pilot.joined && signedAt >= sent && signedAt <= now && externalSignature(signed))
      pilot.signed = true;
    const doc = JSON.parse(new TextDecoder().decode(await verifiedBlob(store, state.signed.draft))) as Doc;
    const offered = new Set(doc.parts?.flatMap((p) => (p.kind === "lines" ? p.items.filter((i) => i.kind === "optional").map((i) => i.id) : [])));
    const shown = signed.parts.filter((p) => p.kind === "lines");
    if (shown.some((p) => [...p.lines, ...p.left].some((item) => offered.has(item.id)))) activity.offeredExtras++;
    if (shown.some((p) => p.lines.some((item) => offered.has(item.id)))) activity.selectedExtras++;
  }
  if (restore && (!activity.indexed || !audit.sealed)) throw Error("Recovery check requires a known sealed sample");
  const stage = beforeFirstJob(store);
  let reviews = 0, drafts = 0;
  if (stage) for (const [account, pilot] of pilots) {
    if (pilot.indexed) continue;
    const pending = await stage(account, pilot.joined);
    if (pending === "review") reviews++;
    else if (pending === "draft") drafts++;
  }
  const group = [...pilots.values()];
  const pilotActivation = {
    firstGroup: group.length,
    waitlisted,
    draftStartedOnly: stage ? drafts : null,
    awaitingReviewOnly: stage ? reviews : null,
    sent: group.filter((p) => p.sends > 0).length,
    sentWithin5Minutes: group.filter((p) => p.quick).length,
    reachedSigning: group.filter((p) => p.frozen).length,
    requestedCode: group.filter((p) => p.code).length,
    signed: group.filter((p) => p.signed).length,
    signedWithoutRecordedInvite: group.filter((p) => p.noInvite).length,
    sentAgain: group.filter((p) => p.sends > 1).length,
  };
  return { activity, pilotActivation, retention: retention(sends, now), ...(restore ? { audit } : {}) };
}
