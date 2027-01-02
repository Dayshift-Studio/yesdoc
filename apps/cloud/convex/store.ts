// The functions the yesdoc server calls. Convex functions are reachable by
// anyone who knows the deployment's address, so every one of them takes the
// store key and refuses a call without it. The key is YESDOC_STORE_KEY, set
// on the Convex deployment and on the server, and nowhere else.
//
// Each mutation is one Convex transaction, which is what makes appendEvent,
// consumeChallenge, settleProposal and the others atomic.

import { makeFunctionReference, mutationGeneric, queryGeneric, type DataModelFromSchemaDefinition, type GenericMutationCtx, type GenericQueryCtx, type MutationBuilder, type QueryBuilder } from "convex/server";
import { v } from "convex/values";

import type { SealRecord, StoredVersion } from "@yesdoc/core";
import { deliveryActivity, JOB_SAMPLE, reserveReminder, updateDelivery } from "../../demo/src/delivery.ts";
import { leased, sameReminder } from "../../demo/src/reminders.ts";
import { enqueue, grantOwners } from "./hooks.ts";
import type schema from "./schema.ts";

// No generated code: the builders are typed straight from the schema.
type DataModel = DataModelFromSchemaDefinition<typeof schema>;
const mutation = mutationGeneric as MutationBuilder<DataModel, "public">;
const query = queryGeneric as QueryBuilder<DataModel, "public">;

const lapse = makeFunctionReference<"mutation">("hooks:lapse");
const GENESIS = "0".repeat(64);

function guard(key: string) {
  const want = process.env.YESDOC_STORE_KEY ?? "";
  let differ = want.length < 24 || key.length !== want.length ? 1 : 0;
  for (let i = 0; i < key.length; i++) differ |= key.charCodeAt(i) ^ want.charCodeAt(i % (want.length || 1));
  if (differ) throw new Error("This store is not open to you.");
}

const same = (a: string, b: string) => {
  let differ = a.length === b.length ? 0 : 1;
  for (let i = 0; i < a.length; i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return differ === 0;
};

/** Convex adds _id and _creationTime to every document; callers never see them. */
const plain = <T extends Record<string, unknown>>(row: T | null) => {
  if (!row) return null;
  const { _id, _creationTime, ...rest } = row;
  return rest;
};

// Versions.

const versionFields = { docId: v.string(), n: v.number(), bytes: v.string(), fingerprint: v.string() };
const sealFields = { sha256: v.string(), docId: v.string(), n: v.number(), sealedAt: v.string(), final: v.optional(v.boolean()) };
type MutationCtx = GenericMutationCtx<DataModel>;

// Count on the same transaction as the new bytes or accepted event. Don't
// date a write by a backdated payment, an ink signature or a browser clock.
const emptyUsage = { bytes: 0, fileBytes: 0, agreements: 0, changes: 0, interim: 0, invoices: 0, receipts: 0, paid: 0 };
type Usage = typeof emptyUsage;
async function addUsage(ctx: MutationCtx, delta: Partial<Usage>) {
  const day = new Date().toISOString().slice(0, 10);
  const row = await ctx.db.query("usageDays").withIndex("by_day", q => q.eq("day", day)).unique();
  if (!row) return ctx.db.insert("usageDays", { day, ...emptyUsage, ...delta });
  for (const k of Object.keys(delta) as (keyof Usage)[]) delta[k] = (row[k] ?? 0) + delta[k]!;
  await ctx.db.patch(row._id, delta);
}

export const usage = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    guard(key);
    const today = new Date().toISOString().slice(0, 10);
    const start = (days: number) => new Date(Date.parse(today) - (days - 1) * 86400000).toISOString().slice(0, 10);
    const rows = await ctx.db.query("usageDays").withIndex("by_day", q => q.gte("day", start(365))).take(365);
    const totals = { ...emptyUsage }, month = { ...emptyUsage };
    const since = start(30);
    for (const row of rows) {
      for (const k of Object.keys(emptyUsage) as (keyof Usage)[]) {
        totals[k] += row[k] ?? 0;
        if (row.day >= since) month[k] += row[k] ?? 0;
      }
    }
    return { totals, month, first: rows[0]?.day ?? null };
  },
});

async function insertVersion(ctx: MutationCtx, version: StoredVersion) {
  const found = await ctx.db.query("versions").withIndex("by_doc", (q) => q.eq("docId", version.docId).eq("n", version.n)).unique();
  if (found) return found.bytes === version.bytes && found.fingerprint === version.fingerprint ? "same" : "conflict";
  await ctx.db.insert("versions", version);
  return "stored";
}

export const putVersion = mutation({
  args: { key: v.string(), ...versionFields },
  handler: async (ctx, { key, ...version }) => {
    guard(key);
    return insertVersion(ctx, version);
  },
});

export const getVersion = query({
  args: { key: v.string(), docId: v.string(), n: v.number() },
  handler: async (ctx, { key, docId, n }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("versions")
        .withIndex("by_doc", (q) => q.eq("docId", docId).eq("n", n))
        .unique(),
    );
  },
});

// The log.

// One active provider contract per installation. The date comes from the
// provider, never the calendar year, the key fingerprint or a subscription.
export const reserveSeal = mutation({
  args: { key: v.string(), start: v.string(), limit: v.union(v.number(), v.null()), docId: v.string(), head: v.string() },
  handler: async (ctx, { key, start, limit, docId, head }) => {
    guard(key);
    const end = new Date(start);
    if (!Number.isFinite(+end) || end.toISOString().slice(0, 10) !== start) throw new Error("Invalid seal period");
    end.setUTCFullYear(end.getUTCFullYear() + 1);
    if (Date.now() < Date.parse(start) || Date.now() >= +end) throw new Error("Outside the authorized seal period");
    const latest = await ctx.db.query("sealTerms").withIndex("by_start").order("desc").first();
    if (latest && latest.start !== start) {
      const previousEnd = new Date(latest.start);
      previousEnd.setUTCFullYear(previousEnd.getUTCFullYear() + 1);
      if (Date.parse(start) < +previousEnd) throw new Error("Seal periods cannot overlap");
    }
    const row = latest?.start === start ? latest : null;
    const attempted = (row?.attempted ?? 0) + 1;
    if (limit !== null && (!Number.isSafeInteger(limit) || attempted > limit)) return null;
    // Check and claim the exact log head in this transaction. The lease exceeds
    // the host's request timeout. A dead worker never restores its allowance.
    const current = await ctx.db.query("log").withIndex("by_doc", q => q.eq("docId", docId)).order("desc").first();
    if ((current?.hash ?? GENESIS) !== head) return "changed" as const;
    const busy = await ctx.db.query("sealReservations")
      .withIndex("by_revision", q => q.eq("docId", docId).eq("head", head)).order("desc").first();
    if (busy && Date.now() - busy._creationTime < 90_000) return "changed" as const;
    if (busy?.returned) await ctx.db.delete(busy._id);
    if (row) await ctx.db.patch(row._id, { attempted });
    const term = row?._id ?? await ctx.db.insert("sealTerms", { start, attempted, returned: 0, errors: 0 });
    const id = await ctx.db.insert("sealReservations", { term, docId, head, returned: false });
    return { id, attempted };
  },
});

export const finishSeal = mutation({
  args: { key: v.string(), id: v.id("sealReservations"), success: v.boolean() },
  handler: async (ctx, { key, id, success }) => {
    guard(key);
    const lease = await ctx.db.get(id);
    if (!lease || lease.returned) return;
    const row = await ctx.db.get(lease.term);
    if (!row) throw new Error("Missing seal period");
    await ctx.db.patch(lease.term, success ? { returned: row.returned + 1 } : { errors: row.errors + 1 });
    if (success) await ctx.db.patch(id, { returned: true });
    else await ctx.db.delete(id);
  },
});

export const sealTerm = query({
  args: { key: v.string(), start: v.string() },
  handler: async (ctx, { key, start }) => {
    guard(key);
    const row = await ctx.db.query("sealTerms").withIndex("by_start", q => q.eq("start", start)).unique();
    return { attempted: row?.attempted ?? 0, returned: row?.returned ?? 0, errors: row?.errors ?? 0 };
  },
});

const line = { docId: v.string(), seq: v.number(), at: v.string(), kind: v.string(), data: v.string(), prev: v.string(), hash: v.string() };

export const appendEvent = mutation({
  args: {
    key: v.string(), line: v.object(line), expectedHead: v.string(),
    record: v.optional(v.union(v.object({ version: v.object(versionFields) }), v.object({
      seal: v.object(sealFields), consume: v.optional(v.object({ id: v.string(), codeHash: v.string() })),
    }))),
  },
  handler: async (ctx, args) => {
    guard(args.key);
    const head = await ctx.db
      .query("log")
      .withIndex("by_doc", (q) => q.eq("docId", args.line.docId))
      .order("desc")
      .first();
    const actual = head?.hash ?? GENESIS;
    if (actual !== args.expectedHead) return { ok: false as const, actual };
    const seq = (head?.seq ?? 0) + 1;
    if (args.line.seq !== seq) return { ok: false as const, wantSeq: seq };
    const record = args.record;
    if (record && "version" in record) {
      if (await insertVersion(ctx, record.version) === "conflict") return { ok: false as const, versionConflict: record.version.n };
    } else if (record) {
      const checked = record.consume;
      if (checked) {
        const challenge = await ctx.db.query("challenges").withIndex("by_challenge", (q) => q.eq("id", checked.id)).unique();
        const now = Date.parse(args.line.at);
        if (!challenge || !same(challenge.codeHash, checked.codeHash) || challenge.docId !== args.line.docId || challenge.n !== record.seal.n ||
            challenge.usedAt !== undefined || challenge.tries >= challenge.maxTries || challenge.expiresAt <= now)
          return { ok: false as const, challengeChanged: true as const };
        await ctx.db.patch(challenge._id, { usedAt: now });
      }
      if (!(await insertSeal(ctx, record.seal))) throw new Error(`Seal ${record.seal.sha256} is already recorded`);
      if (record.seal.final) {
        const lease = await ctx.db.query("sealReservations")
          .withIndex("by_revision", q => q.eq("docId", args.line.docId).eq("head", actual)).order("desc").first();
        if (lease?.returned) await ctx.db.delete(lease._id);
      }
      const kind = args.line.kind;
      const field = kind === "signed" ? (JSON.parse(args.line.data).change ? "changes" : "agreements")
        : kind === "signature" ? "interim" : kind === "invoice.sent" ? "invoices" : "receipts";
      await addUsage(ctx, { [field]: 1, paid: record.seal.final ? 1 : 0 });
    }
    await ctx.db.insert("log", args.line);
    await enqueue(ctx, args.line);
    return { ok: true as const };
  },
});

export const resolveHook = query({
  args: { key: v.string(), owner: v.string(), eventId: v.string() },
  handler: async (ctx, { key, owner, eventId }) => {
    guard(key);
    const id = ctx.db.normalizeId("hookDeliveries", eventId.slice("yd_evt_".length));
    const job = id && await ctx.db.get(id);
    if (!job || job.owner !== owner || Date.now() - job._creationTime >= 7 * 86400_000) return null;
    const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", job.docId)).unique();
    return doc?.owner === owner ? { docId: job.docId, ...(job.ask ? { ask: job.ask } : {}) } : null;
  },
});

export const readLog = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    const rows = await ctx.db
      .query("log")
      .withIndex("by_doc", (q) => q.eq("docId", docId))
      .collect();
    return rows.map((row) => plain(row)!);
  },
});

export const logHead = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("log")
        .withIndex("by_doc", (q) => q.eq("docId", docId))
        .order("desc")
        .first(),
    );
  },
});

// Blobs, in pieces.

export const putBlobPart = mutation({
  args: { key: v.string(), sha256: v.string(), part: v.number(), parts: v.number(), bytes: v.bytes(), toFile: v.optional(v.boolean()) },
  handler: async (ctx, { key, toFile, ...piece }) => {
    guard(key);
    const found = await ctx.db
      .query("blobs")
      .withIndex("by_sha", (q) => q.eq("sha256", piece.sha256).eq("part", piece.part))
      .unique();
    if (!found) {
      const { bytes, ...address } = piece;
      if (toFile) {
        // Commit bytes, pointer and counters together. Never mint a file URL.
        const file = await ctx.storage.store(new Blob([bytes], { type: "application/octet-stream" }));
        await ctx.db.insert("blobs", { ...address, file, size: bytes.byteLength });
      } else {
        await ctx.db.insert("blobs", piece);
      }
      await addUsage(ctx, { bytes: bytes.byteLength, ...(toFile ? { fileBytes: bytes.byteLength } : {}) });
    }
    return null;
  },
});

export const getBlobPart = query({
  args: { key: v.string(), sha256: v.string(), part: v.number() },
  handler: async (ctx, { key, sha256, part }) => {
    guard(key);
    const found = await ctx.db
      .query("blobs")
      .withIndex("by_sha", (q) => q.eq("sha256", sha256).eq("part", part))
      .unique();
    if (!found) return null;
    return "bytes" in found ? { parts: found.parts, bytes: found.bytes } : { parts: found.parts, file: true as const };
  },
});

// Convex exposes authenticated file reads in mutations, not queries. No write
// here. Look up each part by hash so a retry straddling a rollout still reads.
export const readBlobPart = mutation({
  args: { key: v.string(), sha256: v.string(), part: v.number() },
  handler: async (ctx, { key, sha256, part }) => {
    guard(key);
    const found = await ctx.db.query("blobs")
      .withIndex("by_sha", q => q.eq("sha256", sha256).eq("part", part)).unique();
    if (!found) return null;
    if ("bytes" in found) return { parts: found.parts, bytes: found.bytes };
    const stored = await ctx.storage.get(found.file);
    if (!stored || stored.size !== found.size) throw new Error("PDF storage part is missing or incomplete");
    return { parts: found.parts, bytes: await stored.arrayBuffer() };
  },
});

// One-time codes.

export const createChallenge = mutation({
  args: {
    key: v.string(),
    challenge: v.object({ id: v.string(), docId: v.string(), n: v.number(), fingerprint: v.string(), to: v.string(), codeHash: v.string(), expiresAt: v.number(), maxTries: v.number() }),
  },
  handler: async (ctx, { key, challenge }) => {
    guard(key);
    const taken = await ctx.db
      .query("challenges")
      .withIndex("by_challenge", (q) => q.eq("id", challenge.id))
      .unique();
    if (taken) return false;
    await ctx.db.insert("challenges", { ...challenge, tries: 0 });
    return true;
  },
});

export const consumeChallenge = mutation({
  args: { key: v.string(), id: v.string(), codeHash: v.string(), now: v.number(), deferUse: v.optional(v.boolean()) },
  handler: async (ctx, { key, id, codeHash, now, deferUse }) => {
    guard(key);
    const row = await ctx.db
      .query("challenges")
      .withIndex("by_challenge", (q) => q.eq("id", id))
      .unique();
    if (!row) return { ok: false as const, reason: "missing" as const };
    if (row.usedAt !== undefined) return { ok: false as const, reason: "used" as const };
    if (now >= row.expiresAt) return { ok: false as const, reason: "expired" as const };
    if (row.tries >= row.maxTries) return { ok: false as const, reason: "locked" as const };
    if (!same(row.codeHash, codeHash)) {
      await ctx.db.patch(row._id, { tries: row.tries + 1 });
      return { ok: false as const, reason: "wrong" as const, triesLeft: row.maxTries - row.tries - 1 };
    }
    if (!deferUse) await ctx.db.patch(row._id, { usedAt: now });
    const { _id, _creationTime, usedAt, ...challenge } = row;
    return { ok: true as const, challenge };
  },
});

// Seals.

async function insertSeal(ctx: MutationCtx, seal: SealRecord) {
  const taken = await ctx.db.query("seals").withIndex("by_sha", (q) => q.eq("sha256", seal.sha256)).unique();
  if (taken) return false;
  await ctx.db.insert("seals", seal);
  return true;
}

export const recordSeal = mutation({
  args: { key: v.string(), ...sealFields },
  handler: async (ctx, { key, ...seal }) => {
    guard(key);
    return insertSeal(ctx, seal);
  },
});

export const findSealByHash = query({
  args: { key: v.string(), sha256: v.string() },
  handler: async (ctx, { key, sha256 }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("seals")
        .withIndex("by_sha", (q) => q.eq("sha256", sha256))
        .unique(),
    );
  },
});

// The host's list of documents.

export const addDoc = mutation({
  args: { key: v.string(), docId: v.string(), createdAt: v.string(), owner: v.string() },
  handler: async (ctx, { key, docId, createdAt, owner }) => {
    guard(key);
    const found = await ctx.db
      .query("hostDocs")
      .withIndex("by_doc", (q) => q.eq("docId", docId))
      .unique();
    if (!found) await ctx.db.insert("hostDocs", { docId, createdAt, owner });
    return null;
  },
});

export const recordDelivery = mutation({
  args: { key: v.string(), docId: v.string(), event: v.union(
    v.object({ returned: v.literal(true) }),
    v.object({ ask: v.number(), told: v.literal(false) }),
    v.object({ bounced: v.string(), rev: v.number(), round: v.optional(v.number()), at: v.optional(v.number()) }),
    v.object({ noticeFor: v.string(), rev: v.number(), round: v.number(), at: v.number(), sent: v.boolean() }),
    v.object({ rev: v.number(), attempted: v.array(v.string()), failed: v.array(v.string()),
      acceptedAt: v.optional(v.string()), mailedAt: v.optional(v.string()),
      rounds: v.optional(v.array(v.object({ signer: v.string(), round: v.number() }))) })
  ) },
  handler: async (ctx, { key, docId, event }) => {
    guard(key);
    const row = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    if (!row) throw new Error("File the agreement before recording delivery.");
    const before = row.delivery ? JSON.parse(row.delivery) : undefined;
    const next = updateDelivery(before, event);
    if (next === before) return false;
    await ctx.db.patch(row._id, { delivery: JSON.stringify(next) });
    return true;
  },
});

export const getDelivery = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    const row = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    return row?.delivery ? JSON.parse(row.delivery) : null;
  },
});

const reminding = v.object({
  every: v.number(), left: v.number(), dueAt: v.string(), after: v.number(),
  generation: v.optional(v.string()), audience: v.optional(v.string()),
});

export const reserveSigningReminder = mutation({
  args: { key: v.string(), docId: v.string(), attempt: v.object({
    at: v.string(), rev: v.number(), scheduled: v.optional(reminding), retry: v.optional(v.boolean()),
  }) },
  handler: async (ctx, { key, docId, attempt }) => {
    guard(key);
    const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    if (!doc) return false;
    const next = reserveReminder(doc.delivery && JSON.parse(doc.delivery), doc.reminders && JSON.parse(doc.reminders), attempt);
    if (!next) return false;
    await ctx.db.patch(doc._id, { delivery: JSON.stringify(next) });
    return true;
  },
});

const keptReminders = (row?: { dueAt: string }) => ({ reminders: row && JSON.stringify(row), remindAt: row?.dueAt });

export const getReminders = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    const row = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    return row?.reminders ? JSON.parse(row.reminders) : null;
  },
});

export const setReminders = mutation({
  args: { key: v.string(), docId: v.string(), row: v.optional(reminding) },
  handler: async (ctx, { key, docId, row }) => {
    guard(key);
    const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    if (!doc) throw new Error("File the agreement before setting reminders.");
    await ctx.db.patch(doc._id, keptReminders(row));
    return null;
  },
});

/** One transaction reads and holds what is due, so two runs never take the same agreement. */
export const claimReminders = mutation({
  args: { key: v.string(), at: v.string(), until: v.string(), limit: v.number() },
  handler: async (ctx, { key, at, until, limit }) => {
    guard(key);
    const due = await ctx.db.query("hostDocs").withIndex("by_remind", q => q.gt("remindAt", "").lte("remindAt", at)).take(Math.min(limit, 100));
    return Promise.all(due.map(async doc => {
      const reminders = leased(JSON.parse(doc.reminders!), until);
      await ctx.db.patch(doc._id, keptReminders(reminders));
      return { docId: doc.docId, reminders };
    }));
  },
});

export const settleReminders = mutation({
  args: { key: v.string(), docId: v.string(), claimed: reminding, next: v.optional(reminding) },
  handler: async (ctx, { key, docId, claimed, next }) => {
    guard(key);
    const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    if (!doc?.reminders) return null;
    const row = JSON.parse(doc.reminders);
    // Turned off or changed while the run was sending: that choice stands.
    if (!sameReminder(row, claimed)) return null;
    await ctx.db.patch(doc._id, keptReminders(next));
    return null;
  },
});

export const getPayReminders = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    return (await ctx.db.query("hostPayReminders").withIndex("by_doc", q => q.eq("docId", docId)).unique())?.row ?? null;
  },
});

export const setPayReminders = mutation({
  args: { key: v.string(), docId: v.string(), next: v.optional(v.object({ dueAt: v.string(), row: v.string() })) },
  handler: async (ctx, { key, docId, next }) => {
    guard(key);
    const kept = await ctx.db.query("hostPayReminders").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    if (kept && next) await ctx.db.patch(kept._id, next);
    else if (kept) await ctx.db.delete(kept._id);
    else if (next) await ctx.db.insert("hostPayReminders", { docId, ...next });
    return null;
  },
});

export const claimPayReminders = mutation({
  args: { key: v.string(), at: v.string(), until: v.string(), limit: v.number() },
  handler: async (ctx, { key, at, until, limit }) => {
    guard(key);
    const due = await ctx.db.query("hostPayReminders").withIndex("by_due", q => q.lte("dueAt", at)).take(Math.min(limit, 100));
    return Promise.all(due.map(async kept => {
      const row = JSON.stringify({ ...JSON.parse(kept.row), dueAt: until });
      await ctx.db.patch(kept._id, { dueAt: until, row });
      return { docId: kept.docId, row };
    }));
  },
});

export const settlePayReminders = mutation({
  args: { key: v.string(), docId: v.string(), claimed: v.string(), next: v.optional(v.object({ dueAt: v.string(), row: v.string() })) },
  handler: async (ctx, { key, docId, claimed, next }) => {
    guard(key);
    const kept = await ctx.db.query("hostPayReminders").withIndex("by_doc", q => q.eq("docId", docId)).unique();
    // Turned off or changed since the run took it: that choice stands.
    if (kept?.row !== claimed) return false;
    if (next) await ctx.db.patch(kept._id, next);
    else await ctx.db.delete(kept._id);
    return true;
  },
});

export const getDueRow = query({
  args: { key: v.string(), kind: v.string(), docId: v.string() },
  handler: async (ctx, { key, kind, docId }) => {
    guard(key);
    return (await ctx.db.query("hostDueRows").withIndex("by_doc", q => q.eq("kind", kind).eq("docId", docId)).unique())?.row ?? null;
  },
});

export const setDueRow = mutation({
  args: { key: v.string(), kind: v.string(), docId: v.string(), next: v.optional(v.object({ dueAt: v.string(), row: v.string() })) },
  handler: async (ctx, { key, kind, docId, next }) => {
    guard(key);
    const kept = await ctx.db.query("hostDueRows").withIndex("by_doc", q => q.eq("kind", kind).eq("docId", docId)).unique();
    if (kept && next) await ctx.db.patch(kept._id, next);
    else if (kept) await ctx.db.delete(kept._id);
    else if (next) await ctx.db.insert("hostDueRows", { kind, docId, ...next });
    return null;
  },
});

export const claimDueRows = mutation({
  args: { key: v.string(), kind: v.string(), at: v.string(), until: v.string(), limit: v.number() },
  handler: async (ctx, { key, kind, at, until, limit }) => {
    guard(key);
    const due = await ctx.db.query("hostDueRows").withIndex("by_due", q => q.eq("kind", kind).lte("dueAt", at)).take(Math.min(limit, 100));
    return Promise.all(due.map(async kept => {
      const row = JSON.stringify({ ...JSON.parse(kept.row), dueAt: until });
      await ctx.db.patch(kept._id, { dueAt: until, row });
      return { docId: kept.docId, row };
    }));
  },
});

export const settleDueRow = mutation({
  args: { key: v.string(), kind: v.string(), docId: v.string(), claimed: v.string(), next: v.optional(v.object({ dueAt: v.string(), row: v.string() })) },
  handler: async (ctx, { key, kind, docId, claimed, next }) => {
    guard(key);
    const kept = await ctx.db.query("hostDueRows").withIndex("by_doc", q => q.eq("kind", kind).eq("docId", docId)).unique();
    // Changed since the run took it: that stands.
    if (kept?.row !== claimed) return false;
    if (next) await ctx.db.patch(kept._id, next);
    else await ctx.db.delete(kept._id);
    return true;
  },
});

export const listDocs = query({
  args: { key: v.string(), limit: v.number(), owner: v.optional(v.string()) },
  handler: async (ctx, { key, limit, owner }) => {
    guard(key);
    const rows = owner
      ? await ctx.db
          .query("hostDocs")
          .withIndex("by_owner", (q) => q.eq("owner", owner))
          .order("desc")
          .take(limit)
      : await ctx.db.query("hostDocs").withIndex("by_created").order("desc").take(limit);
    return rows.map((row) => row.docId);
  },
});

// Continue through the same index with the native cursor. In particular,
// createdAt alone cannot distinguish jobs filed at the same millisecond.
export const pageDocs = query({
  args: { key: v.string(), limit: v.number(), owner: v.optional(v.string()), cursor: v.optional(v.string()) },
  handler: async (ctx, { key, limit, owner, cursor }) => {
    guard(key);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error("Invalid page size");
    const index = () => owner === undefined
      ? ctx.db.query("hostDocs").withIndex("by_created")
      : ctx.db.query("hostDocs").withIndex("by_owner", q => q.eq("owner", owner));
    const batch = await index().order("desc").paginate({ numItems: limit, cursor: cursor ?? null });
    // Convex can return a cursor on an exactly full last page. One indexed
    // lookup at the opposite end keeps that empty page out of the web UI.
    const more = !batch.isDone && batch.page.at(-1)?._id !== (await index().first())?._id;
    return {
      rows: batch.page.map(({ docId, owner, createdAt, delivery, reminders }) => ({
        docId, owner, createdAt, ...(delivery ? { delivery: JSON.parse(delivery) } : {}), ...(reminders ? { reminders: JSON.parse(reminders) } : {}),
      })),
      ...(more ? { cursor: batch.continueCursor } : {}),
    };
  },
});

/** How many documents one business sent since a time, counting no higher than `most`. */
export const countDocsSince = query({
  args: { key: v.string(), owner: v.string(), since: v.string(), most: v.number() },
  handler: async (ctx, { key, owner, since, most }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostDocs")
      .withIndex("by_owner", (q) => q.eq("owner", owner).gt("createdAt", since))
      .take(Math.max(0, Math.min(most, 1000)));
    return rows.length;
  },
});

export const ownerOfDoc = query({
  args: { key: v.string(), docId: v.string() },
  handler: async (ctx, { key, docId }) => {
    guard(key);
    const found = await ctx.db
      .query("hostDocs")
      .withIndex("by_doc", (q) => q.eq("docId", docId))
      .unique();
    return found?.owner ?? null;
  },
});

// The businesses on this install, and the links they sign in with.

export const recentAccounts = query({
  args: { key: v.string(), limit: v.number() },
  handler: async (ctx, { key, limit }) => {
    guard(key);
    const rows = await ctx.db.query("hostAccounts").withIndex("by_created").order("desc").take(500);
    return rows.filter(r => !r.mergedInto && !r.email.startsWith("guest:")).slice(0, Math.max(0, Math.min(limit, 100))).map(r => plain(r)!);
  },
});

export const getAccount = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("hostAccounts")
        .withIndex("by_account", (q) => q.eq("id", id))
        .unique(),
    );
  },
});

/** The account for this address, made from `fresh` if there is none. One step, so two sign-ins at once make one account. */
export const ensureAccount = mutation({
  args: { key: v.string(), fresh: v.object({ id: v.string(), email: v.string(), createdAt: v.string() }) },
  handler: async (ctx, { key, fresh }) => {
    guard(key);
    const kept = await ctx.db
      .query("hostAccounts")
      .withIndex("by_email", (q) => q.eq("email", fresh.email))
      .unique();
    if (kept) return plain(kept)!;
    await ctx.db.insert("hostAccounts", fresh);
    return fresh;
  },
});

/** A guest's work now belongs to another account. Only a guest not yet merged. */
export const mergeGuest = mutation({
  args: { key: v.string(), guest: v.string(), into: v.string() },
  handler: async (ctx, { key, guest, into }) => {
    guard(key);
    const row = await ctx.db
      .query("hostAccounts")
      .withIndex("by_account", (q) => q.eq("id", guest))
      .unique();
    if (!row || guest === into || !row.email.startsWith("guest:") || row.mergedInto) return false;
    await ctx.db.patch(row._id, { mergedInto: into });
    return true;
  },
});

export const putSignInLink = mutation({
  args: { key: v.string(), link: v.object({ hash: v.string(), email: v.string(), createdAt: v.string(), expiresAt: v.string(), code: v.optional(v.string()) }) },
  handler: async (ctx, { key, link }) => {
    guard(key);
    await ctx.db.insert("hostSignInLinks", { ...link, used: false });
    return null;
  },
});

export const peekSignInLink = query({
  args: { key: v.string(), hash: v.string(), now: v.string() },
  handler: async (ctx, { key, hash, now }) => {
    guard(key);
    const link = await ctx.db
      .query("hostSignInLinks")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    return link && !link.used && link.expiresAt >= now ? link.email : null;
  },
});

/** Uses a link up and returns its address. One step, so a link signs in once. */
export const useSignInLink = mutation({
  args: { key: v.string(), hash: v.string(), now: v.string() },
  handler: async (ctx, { key, hash, now }) => {
    guard(key);
    const link = await ctx.db
      .query("hostSignInLinks")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    if (!link || link.used || link.expiresAt < now) return null;
    await ctx.db.patch(link._id, { used: true });
    return link.email;
  },
});

/** As CODE_TRIES in the demo host's accounts. */
const CODE_TRIES = 5;

/** Tries a code against the newest email still open for an address. One step, so a code signs in once
 * and the wrong tries are counted exactly. */
export const useSignInCode = mutation({
  args: { key: v.string(), email: v.string(), code: v.string(), now: v.string() },
  handler: async (ctx, { key, email, code, now }) => {
    guard(key);
    // An address gets at most a few emails an hour, so the newest few hold the open one.
    const recent = await ctx.db
      .query("hostSignInLinks")
      .withIndex("by_email", (q) => q.eq("email", email))
      .order("desc")
      .take(20);
    const open = recent.find((link) => link.code && !link.used && link.expiresAt >= now);
    if (!open) return false;
    if (open.code === code) {
      await ctx.db.patch(open._id, { used: true });
      return true;
    }
    const misses = (open.misses ?? 0) + 1;
    await ctx.db.patch(open._id, { misses, used: misses >= CODE_TRIES });
    return false;
  },
});

export const countSignInLinks = query({
  args: { key: v.string(), since: v.string(), email: v.optional(v.string()) },
  handler: async (ctx, { key, since, email }) => {
    guard(key);
    // The caller caps both counts well under this, so a full page is never read.
    const rows = email
      ? await ctx.db
          .query("hostSignInLinks")
          .withIndex("by_email", (q) => q.eq("email", email).gt("createdAt", since))
          .take(1000)
      : await ctx.db
          .query("hostSignInLinks")
          .withIndex("by_created", (q) => q.gt("createdAt", since))
          .take(1000);
    return rows.length;
  },
});

// What an assistant proposed and a person has not sent yet.

const proposal = {
  id: v.string(),
  kind: v.string(),
  docId: v.optional(v.string()),
  baseRev: v.optional(v.number()),
  input: v.string(),
  note: v.string(),
  at: v.string(),
  status: v.string(),
  sentDocId: v.optional(v.string()),
  owner: v.string(),
};

export const addProposal = mutation({
  args: { key: v.string(), proposal: v.object(proposal) },
  handler: async (ctx, args) => {
    guard(args.key);
    const found = await ctx.db
      .query("hostProposals")
      .withIndex("by_proposal", (q) => q.eq("id", args.proposal.id))
      .unique();
    if (!found) await ctx.db.insert("hostProposals", args.proposal);
    return null;
  },
});

export const getProposal = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("hostProposals")
        .withIndex("by_proposal", (q) => q.eq("id", id))
        .unique(),
    );
  },
});

export const waitingProposals = query({
  args: { key: v.string(), limit: v.number(), owner: v.string() },
  handler: async (ctx, { key, limit, owner }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostProposals")
      .withIndex("by_owner", (q) => q.eq("owner", owner).eq("status", "waiting"))
      .order("desc")
      .take(limit);
    return rows.map((row) => plain(row)!);
  },
});

export const reserveProposalSend = mutation({
  args: { key: v.string(), id: v.string(), docId: v.string() },
  handler: async (ctx, { key, id, docId }) => {
    guard(key);
    const found = await ctx.db.query("hostProposals").withIndex("by_proposal", (q) => q.eq("id", id)).unique();
    if (!found || found.status === "dismissed") return null;
    if (found.sentDocId) return found.sentDocId;
    if (found.status !== "waiting") return null;
    await ctx.db.patch(found._id, { sentDocId: docId });
    return docId;
  },
});

export const settleProposal = mutation({
  args: { key: v.string(), id: v.string(), status: v.string(), sentDocId: v.optional(v.string()) },
  handler: async (ctx, { key, id, status, sentDocId }) => {
    guard(key);
    const found = await ctx.db
      .query("hostProposals")
      .withIndex("by_proposal", (q) => q.eq("id", id))
      .unique();
    if (!found || found.status !== "waiting" || (found.sentDocId && found.sentDocId !== sentDocId)) return false;
    await ctx.db.patch(found._id, { status, ...(sentDocId ? { sentDocId } : {}) });
    return true;
  },
});

/** Hands the proposals still waiting for one business to another. A guest has few, so one page holds them. */
export const reownProposals = mutation({
  args: { key: v.string(), from: v.string(), to: v.string() },
  handler: async (ctx, { key, from, to }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostProposals")
      .withIndex("by_owner", (q) => q.eq("owner", from).eq("status", "waiting"))
      .take(200);
    for (const row of rows) await ctx.db.patch(row._id, { owner: to });
    return null;
  },
});

// Sends waiting for their sender.

const waitingSend = { statusHash: v.string(), confirmHash: v.string(), input: v.string(), senderEmail: v.string(), createdAt: v.string(), expiresAt: v.string() };

export const addWaitingSend = mutation({
  args: { key: v.string(), send: v.object(waitingSend) },
  handler: async (ctx, args) => {
    guard(args.key);
    const existing = await ctx.db.query("hostWaitingSends").withIndex("by_status", q => q.eq("statusHash", args.send.statusHash)).unique();
    if (!existing) await ctx.db.insert("hostWaitingSends", args.send);
    return null;
  },
});

export const waitingSendByStatus = query({
  args: { key: v.string(), hash: v.string() },
  handler: async (ctx, { key, hash }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("hostWaitingSends")
        .withIndex("by_status", (q) => q.eq("statusHash", hash))
        .unique(),
    );
  },
});

export const waitingSendByConfirm = query({
  args: { key: v.string(), hash: v.string() },
  handler: async (ctx, { key, hash }) => {
    guard(key);
    return plain(
      await ctx.db
        .query("hostWaitingSends")
        .withIndex("by_confirm", (q) => q.eq("confirmHash", hash))
        .unique(),
    );
  },
});

/** Marks a waiting send as sent. False when it already was, so two presses make one document. */
export const claimWaitingSend = mutation({
  args: { key: v.string(), hash: v.string(), docId: v.string() },
  handler: async (ctx, { key, hash, docId }) => {
    guard(key);
    const found = await ctx.db
      .query("hostWaitingSends")
      .withIndex("by_confirm", (q) => q.eq("confirmHash", hash))
      .unique();
    if (!found || found.docId) return false;
    await ctx.db.patch(found._id, { docId });
    return true;
  },
});

export const claimWaitingSendMail = mutation({
  args: { key: v.string(), hash: v.string(), now: v.string(), until: v.string() },
  handler: async (ctx, { key, hash, now, until }) => {
    guard(key);
    const found = await ctx.db.query("hostWaitingSends").withIndex("by_confirm", (q) => q.eq("confirmHash", hash)).unique();
    if (!found?.docId || found.mailed || (found.mailUntil && found.mailUntil > now)) return false;
    await ctx.db.patch(found._id, { mailUntil: until, mailed: undefined });
    return true;
  },
});

export const recordWaitingSendMail = mutation({
  args: { key: v.string(), hash: v.string(), until: v.string(), mailed: v.boolean() },
  handler: async (ctx, { key, hash, until, mailed }) => {
    guard(key);
    const found = await ctx.db.query("hostWaitingSends").withIndex("by_confirm", (q) => q.eq("confirmHash", hash)).unique();
    if (found?.mailUntil === until) await ctx.db.patch(found._id, { mailed, mailUntil: undefined });
    return null;
  },
});

export const countWaitingSends = query({
  args: { key: v.string(), since: v.string(), senderEmail: v.optional(v.string()) },
  handler: async (ctx, { key, since, senderEmail }) => {
    guard(key);
    // The caller caps both counts well under this, so a full page is never read.
    const rows = senderEmail
      ? await ctx.db
          .query("hostWaitingSends")
          .withIndex("by_sender", (q) => q.eq("senderEmail", senderEmail).gt("createdAt", since))
          .take(1000)
      : await ctx.db
          .query("hostWaitingSends")
          .withIndex("by_created", (q) => q.gt("createdAt", since))
          .take(1000);
    return rows.length;
  },
});

export const clearWaitingSends = mutation({
  args: { key: v.string(), before: v.string() },
  handler: async (ctx, { key, before }) => {
    guard(key);
    // Oldest first, a batch at a time: the rest go on the next call.
    const rows = await ctx.db.query("hostWaitingSends").withIndex("by_doc_expiry", (q) => q.eq("docId", undefined).lt("expiresAt", before)).take(200);
    for (const row of rows) await ctx.db.delete(row._id);
    return null;
  },
});

// YesDoc's plain read, one per wording. Keeping is one mutation, so two pages written at once settle on the same read.

const plainRead = (ctx: { db: any }, readKey: string) =>
  ctx.db
    .query("hostPlainReads")
    .withIndex("by_key", (q: any) => q.eq("readKey", readKey))
    .unique();

export const getPlainRead = query({
  args: { key: v.string(), readKey: v.string() },
  handler: async (ctx, { key, readKey }) => {
    guard(key);
    return ((await plainRead(ctx, readKey))?.body as string | undefined) ?? null;
  },
});

/** Keeps a read unless one is kept already, and returns the one that stands. */
export const keepPlainRead = mutation({
  args: { key: v.string(), readKey: v.string(), body: v.string() },
  handler: async (ctx, { key, readKey, body }) => {
    guard(key);
    const found = await plainRead(ctx, readKey);
    if (found) return found.body as string;
    await ctx.db.insert("hostPlainReads", { readKey, body });
    return body;
  },
});

// Notes a reader's own assistant left for them.

const readerNotes = (ctx: { db: any }, keyHash: string) =>
  ctx.db
    .query("hostReaderNotes")
    .withIndex("by_key", (q: any) => q.eq("keyHash", keyHash))
    .unique();

/** Starts an empty set unless `most` were started on the document since `since`. One transaction, so two calls can't both slip under the cap. */
export const startReaderNotes = mutation({
  args: { key: v.string(), keyHash: v.string(), docId: v.string(), createdAt: v.string(), body: v.string(), since: v.string(), most: v.number() },
  handler: async (ctx, { key, keyHash, docId, createdAt, body, since, most }) => {
    guard(key);
    const lately = await ctx.db
      .query("hostReaderNotes")
      .withIndex("by_doc", (q) => q.eq("docId", docId).gt("createdAt", since))
      .take(most);
    if (lately.length >= most || (await readerNotes(ctx, keyHash))) return false;
    await ctx.db.insert("hostReaderNotes", { keyHash, docId, createdAt, body });
    return true;
  },
});

export const getReaderNotes = query({
  args: { key: v.string(), keyHash: v.string() },
  handler: async (ctx, { key, keyHash }) => {
    guard(key);
    return ((await readerNotes(ctx, keyHash))?.body as string | undefined) ?? null;
  },
});

export const leaveReaderNotes = mutation({
  args: { key: v.string(), keyHash: v.string(), body: v.string() },
  handler: async (ctx, { key, keyHash, body }) => {
    guard(key);
    const found = await readerNotes(ctx, keyHash);
    if (!found) return false;
    await ctx.db.patch(found._id, { body });
    return true;
  },
});

export const forgetReaderNotes = mutation({
  args: { key: v.string(), keyHash: v.string() },
  handler: async (ctx, { key, keyHash }) => {
    guard(key);
    const found = await readerNotes(ctx, keyHash);
    if (found) await ctx.db.delete(found._id);
    return null;
  },
});

// The connector's OAuth side. Using a code or a refresh token up is one mutation, so it works once.

const oauthClient = v.object({ id: v.string(), name: v.string(), redirectUris: v.array(v.string()), createdAt: v.string() });
const oauthCode = v.object({
  hash: v.string(),
  clientId: v.string(),
  account: v.string(),
  redirectUri: v.string(),
  challenge: v.string(),
  resource: v.optional(v.string()),
  expiresAt: v.string(),
});
const oauthToken = v.object({
  hash: v.string(),
  kind: v.union(v.literal("access"), v.literal("refresh")),
  clientId: v.string(),
  account: v.string(),
  grant: v.string(),
  createdAt: v.string(),
  expiresAt: v.string(),
});

export const addOAuthClient = mutation({
  args: { key: v.string(), client: oauthClient },
  handler: async (ctx, { key, client }) => {
    guard(key);
    const there = await ctx.db
      .query("hostOAuthClients")
      .withIndex("by_client", (q) => q.eq("id", client.id))
      .unique();
    if (there) throw new Error(`Client ${client.id} already exists`);
    await ctx.db.insert("hostOAuthClients", client);
    return null;
  },
});

export const getOAuthClient = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    const row = await ctx.db
      .query("hostOAuthClients")
      .withIndex("by_client", (q) => q.eq("id", id))
      .unique();
    return plain(row);
  },
});

export const countOAuthClients = query({
  args: { key: v.string(), since: v.string() },
  handler: async (ctx, { key, since }) => {
    guard(key);
    // Counted to hold a cap, so no more than a cap's worth is read.
    const rows = await ctx.db
      .query("hostOAuthClients")
      .withIndex("by_created", (q) => q.gt("createdAt", since))
      .take(1000);
    return rows.length;
  },
});

export const putOAuthCode = mutation({
  args: { key: v.string(), code: oauthCode },
  handler: async (ctx, { key, code }) => {
    guard(key);
    await ctx.db.insert("hostOAuthCodes", code);
    return null;
  },
});

export const useOAuthCode = mutation({
  args: { key: v.string(), hash: v.string(), now: v.string() },
  handler: async (ctx, { key, hash, now }) => {
    guard(key);
    const row = await ctx.db
      .query("hostOAuthCodes")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .first();
    if (!row) return null;
    await ctx.db.delete(row._id);
    return row.expiresAt >= now ? plain(row) : null;
  },
});

export const putOAuthToken = mutation({
  args: { key: v.string(), token: oauthToken },
  handler: async (ctx, { key, token }) => {
    guard(key);
    await ctx.db.insert("hostOAuthTokens", token);
    return null;
  },
});

export const getOAuthAccess = query({
  args: { key: v.string(), hash: v.string(), now: v.string() },
  handler: async (ctx, { key, hash, now }) => {
    guard(key);
    const row = await ctx.db
      .query("hostOAuthTokens")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .first();
    return row && row.kind === "access" && row.expiresAt >= now ? plain(row) : null;
  },
});

export const useOAuthRefresh = mutation({
  args: { key: v.string(), hash: v.string(), now: v.string() },
  handler: async (ctx, { key, hash, now }) => {
    guard(key);
    const row = await ctx.db
      .query("hostOAuthTokens")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .first();
    if (!row || row.kind !== "refresh") return null;
    await ctx.db.delete(row._id);
    const expired = await ctx.db
      .query("hostOAuthTokens")
      .withIndex("by_account", (q) => q.eq("account", row.account).eq("grant", row.grant))
      .take(200);
    for (const old of expired) if (old.kind === "access" && old.expiresAt < now) await ctx.db.delete(old._id);
    return row.expiresAt >= now ? plain(row) : null;
  },
});

export const listOAuthGrants = query({
  args: { key: v.string(), account: v.string(), now: v.string() },
  handler: async (ctx, { key, account, now }) => {
    guard(key);
    const owners = await grantOwners(ctx, account);
    const rows = (await Promise.all(owners.map(owner => ctx.db
      .query("hostOAuthTokens")
      .withIndex("by_account", (q) => q.eq("account", owner))
      .take(2000)))).flat();
    const first = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (row.kind !== "refresh" || row.expiresAt < now) continue;
      const kept = first.get(row.grant);
      if (!kept || kept.createdAt > row.createdAt) first.set(row.grant, row);
    }
    const grants = [];
    for (const row of first.values()) {
      const client = await ctx.db
        .query("hostOAuthClients")
        .withIndex("by_client", (q) => q.eq("id", row.clientId))
        .unique();
      grants.push({ grant: row.grant, clientId: row.clientId, clientName: client?.name ?? "An assistant", since: row.createdAt });
    }
    return grants.sort((a, b) => (a.since < b.since ? 1 : -1));
  },
});

export const endOAuthGrant = mutation({
  args: { key: v.string(), account: v.string(), grant: v.string() },
  handler: async (ctx, { key, account, grant }) => {
    guard(key);
    for (const owner of await grantOwners(ctx, account)) {
      const rows = await ctx.db
        .query("hostOAuthTokens")
        .withIndex("by_account", (q) => q.eq("account", owner).eq("grant", grant))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
    }
    // An assistant that was disconnected hears nothing more.
    for (const sub of await subsOf(ctx, account)) if (sub.grant === grant) await ctx.db.delete(sub._id);
    return null;
  },
});

// Assistants to wake when a client does something. Convex delivers (hooks.ts, events.ts).

const subsOf = (ctx: GenericQueryCtx<DataModel>, owner: string) => ctx.db.query("hostEventSubs").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
const subNamed = (ctx: GenericQueryCtx<DataModel>, id: string) => ctx.db.query("hostEventSubs").withIndex("by_sub", (q) => q.eq("id", id)).unique();

export const getEventSub = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    return plain(await subNamed(ctx, id));
  },
});

/** Makes or renews one, unless the account already has `most` others that still run. */
export const keepEventSub = mutation({
  args: {
    key: v.string(), now: v.string(), most: v.number(),
    sub: v.object({ id: v.string(), owner: v.string(), grant: v.string(), name: v.string(), docId: v.optional(v.string()), url: v.string(), secret: v.string(), expiresAt: v.string() }),
  },
  handler: async (ctx, { key, sub, now, most }) => {
    guard(key);
    const live = (await subsOf(ctx, sub.owner)).filter((one) => one.expiresAt > now && one.id !== sub.id);
    if (live.length >= most) return false;
    const held = await subNamed(ctx, sub.id);
    const row = held?._id ?? (await ctx.db.insert("hostEventSubs", sub));
    if (held) await ctx.db.replace(row, sub);
    await ctx.scheduler.runAt(Date.parse(sub.expiresAt) + 1000, lapse, { id: row });
    return true;
  },
});

export const dropEventSub = mutation({
  args: { key: v.string(), owner: v.string(), id: v.string() },
  handler: async (ctx, { key, owner, id }) => {
    guard(key);
    const held = await subNamed(ctx, id);
    if (held?.owner === owner) await ctx.db.delete(held._id);
    return null;
  },
});

/** Counts one callback check, unless `most` were made since `since`: one transaction. */
export const checkEventSub = mutation({
  args: { key: v.string(), owner: v.string(), at: v.string(), since: v.string(), most: v.number() },
  handler: async (ctx, { key, owner, at, since, most }) => {
    guard(key);
    const rows = await ctx.db.query("hostEventChecks").withIndex("by_owner", (q) => q.eq("owner", owner)).collect();
    for (const row of rows) if (row.at <= since) await ctx.db.delete(row._id);
    if (rows.filter((row) => row.at > since).length >= most) return false;
    await ctx.db.insert("hostEventChecks", { owner, at });
    return true;
  },
});

// Agreements an assistant is building live, beside the chat.

const draftRow = { id: v.string(), owner: v.string(), rev: v.number(), createdAt: v.string(), body: v.string() };

export const getDraft = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    const row = await ctx.db
      .query("hostDrafts")
      .withIndex("by_draft", (q) => q.eq("id", id))
      .unique();
    return row ? row.body : null;
  },
});

/** Only a draft's revision: what its live page watches, without carrying the whole draft. */
export const draftRev = query({
  args: { key: v.string(), id: v.string() },
  handler: async (ctx, { key, id }) => {
    guard(key);
    const row = await ctx.db
      .query("hostDrafts")
      .withIndex("by_draft", (q) => q.eq("id", id))
      .unique();
    return row ? row.rev : null;
  },
});

export const addDraft = mutation({
  args: { key: v.string(), draft: v.object(draftRow) },
  handler: async (ctx, { key, draft }) => {
    guard(key);
    await ctx.db.insert("hostDrafts", draft);
    return null;
  },
});

/** Saves only on top of the revision the caller read: one transaction.
 * What the person tried on the page since that read is kept. */
export const saveDraft = mutation({
  args: { key: v.string(), id: v.string(), rev: v.number(), body: v.string() },
  handler: async (ctx, { key, id, rev, body }) => {
    guard(key);
    const row = await ctx.db
      .query("hostDrafts")
      .withIndex("by_draft", (q) => q.eq("id", id))
      .unique();
    if (!row || row.rev !== rev) return false;
    const { answers, answeredAt } = JSON.parse(row.body);
    await ctx.db.patch(row._id, { rev: rev + 1, body: answeredAt ? JSON.stringify({ ...JSON.parse(body), answers, answeredAt }) : body });
    return true;
  },
});

/** What the person tried on the live page, kept on the draft without a new revision. */
export const triedOnDraft = mutation({
  args: { key: v.string(), id: v.string(), answers: v.string(), at: v.string() },
  handler: async (ctx, { key, id, answers, at }) => {
    guard(key);
    const row = await ctx.db
      .query("hostDrafts")
      .withIndex("by_draft", (q) => q.eq("id", id))
      .unique();
    if (!row) return null;
    await ctx.db.patch(row._id, { body: JSON.stringify({ ...JSON.parse(row.body), answers: JSON.parse(answers), answeredAt: at }) });
    return null;
  },
});

export const countDrafts = query({
  args: { key: v.string(), owner: v.string(), since: v.string() },
  handler: async (ctx, { key, owner, since }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostDrafts")
      .withIndex("by_owner", (q) => q.eq("owner", owner).gt("createdAt", since))
      .take(1000);
    return rows.length;
  },
});

export const listDrafts = query({
  args: { key: v.string(), owner: v.string(), limit: v.number() },
  handler: async (ctx, { key, owner, limit }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostDrafts")
      .withIndex("by_owner", (q) => q.eq("owner", owner))
      .order("desc")
      .take(limit);
    return rows.map((row) => row.body);
  },
});

/** Hands one business's drafts to another (a guest confirming its email). */
export const reownDrafts = mutation({
  args: { key: v.string(), from: v.string(), to: v.string() },
  handler: async (ctx, { key, from, to }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostDrafts")
      .withIndex("by_owner", (q) => q.eq("owner", from))
      .take(1000);
    for (const row of rows) await ctx.db.patch(row._id, { owner: to, body: JSON.stringify({ ...JSON.parse(row.body), owner: to }) });
    return null;
  },
});

// The brand each business uses now.

export const getBrand = query({
  args: { key: v.string(), owner: v.string() },
  handler: async (ctx, { key, owner }) => {
    guard(key);
    return plain(await ctx.db.query("hostBrands").withIndex("by_owner", (q) => q.eq("owner", owner)).first());
  },
});

export const setBrand = mutation({
  args: { key: v.string(), owner: v.string(), brand: v.optional(v.string()), at: v.string() },
  handler: async (ctx, { key, owner, brand, at }) => {
    guard(key);
    const row = await ctx.db.query("hostBrands").withIndex("by_owner", (q) => q.eq("owner", owner)).first();
    if (!brand) {
      if (row) await ctx.db.delete(row._id);
      return null;
    }
    if (row) await ctx.db.patch(row._id, { brand, at });
    else await ctx.db.insert("hostBrands", { owner, brand, at });
    return null;
  },
});

// What each business chose about its usual agreements.

export const listUsualPrefs = query({
  args: { key: v.string(), owner: v.string() },
  handler: async (ctx, { key, owner }) => {
    guard(key);
    return (await ctx.db.query("hostUsuals").withIndex("by_usual", (q) => q.eq("owner", owner)).collect()).map((row) => row.body);
  },
});

export const setUsualPref = mutation({
  args: { key: v.string(), owner: v.string(), usual: v.string(), body: v.string() },
  handler: async (ctx, { key, owner, usual, body }) => {
    guard(key);
    const row = await ctx.db.query("hostUsuals").withIndex("by_usual", (q) => q.eq("owner", owner).eq("key", usual)).first();
    if (row) await ctx.db.patch(row._id, { body });
    else await ctx.db.insert("hostUsuals", { owner, key: usual, body });
    return null;
  },
});

// Screens a person opened for their agent to show a draft on.

export const openScreen = mutation({
  args: { key: v.string(), token: v.string(), code: v.string(), createdAt: v.string(), since: v.string() },
  handler: async (ctx, { key, token, code, createdAt, since }) => {
    guard(key);
    const taken = await ctx.db
      .query("hostScreens")
      .withIndex("by_code", (q) => q.eq("code", code).gte("createdAt", since))
      .first();
    if (taken) return false;
    await ctx.db.insert("hostScreens", { token, code, createdAt });
    return true;
  },
});

/** Shows a draft on the screen with this code, unless another business's agent holds it: one transaction. */
export const pointScreen = mutation({
  args: { key: v.string(), code: v.string(), since: v.string(), draftId: v.string(), owner: v.string() },
  handler: async (ctx, { key, code, since, draftId, owner }) => {
    guard(key);
    const row = await ctx.db
      .query("hostScreens")
      .withIndex("by_code", (q) => q.eq("code", code).gte("createdAt", since))
      .first();
    if (!row || (row.owner && row.owner !== owner)) return false;
    await ctx.db.patch(row._id, { draftId, owner });
    return true;
  },
});

export const getScreen = query({
  args: { key: v.string(), token: v.string() },
  handler: async (ctx, { key, token }) => {
    guard(key);
    const row = await ctx.db
      .query("hostScreens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    return row ? { token: row.token, code: row.code, at: row.createdAt, ...(row.draftId ? { draftId: row.draftId } : {}), ...(row.owner ? { owner: row.owner } : {}), heard: row.heard ?? 0 } : null;
  },
});

/** Counts one reading of what a screen heard on a call, up to `max`: one transaction. */
export const tallyScreen = mutation({
  args: { key: v.string(), token: v.string(), max: v.number() },
  handler: async (ctx, { key, token, max }) => {
    guard(key);
    const row = await ctx.db
      .query("hostScreens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (!row || (row.heard ?? 0) >= max) return false;
    await ctx.db.patch(row._id, { heard: (row.heard ?? 0) + 1 });
    return true;
  },
});

export const reownScreens = mutation({
  args: { key: v.string(), from: v.string(), to: v.string() },
  handler: async (ctx, { key, from, to }) => {
    guard(key);
    const rows = await ctx.db
      .query("hostScreens")
      .withIndex("by_owner", (q) => q.eq("owner", from))
      .take(200);
    for (const row of rows) await ctx.db.patch(row._id, { owner: to });
    return null;
  },
});

// Each person's desk for their own agent (apps/demo/src/desk.ts).

const deskRow = (ctx: { db: any }, email: string, kind: string, ref: string) =>
  ctx.db.query("hostDesk").withIndex("by_ref", (q: any) => q.eq("email", email).eq("kind", kind).eq("ref", ref)).unique();

/** Keeps a row once: "sent" and "ask" rows are never kept twice. */
export const deskPut = mutation({
  args: { key: v.string(), email: v.string(), kind: v.string(), ref: v.string(), at: v.string(), body: v.string(), replace: v.boolean() },
  handler: async (ctx, { key, email, kind, ref, at, body, replace }) => {
    guard(key);
    const found = await deskRow(ctx, email, kind, ref);
    if (found) {
      if (replace) await ctx.db.patch(found._id, { at, body });
      return replace;
    }
    await ctx.db.insert("hostDesk", { email, kind, ref, at, body });
    return true;
  },
});

/** A question, unless `most` were asked from this address since `since`: one transaction. */
export const deskAsk = mutation({
  args: { key: v.string(), email: v.string(), ref: v.string(), at: v.string(), body: v.string(), since: v.string(), most: v.number() },
  handler: async (ctx, { key, email, ref, at, body, since, most }) => {
    guard(key);
    const lately = await ctx.db.query("hostDesk").withIndex("by_at", (q) => q.eq("email", email).eq("kind", "ask").gt("at", since)).take(most);
    if (lately.length >= most || (await deskRow(ctx, email, "ask", ref))) return false;
    await ctx.db.insert("hostDesk", { email, kind: "ask", ref, at, body });
    return true;
  },
});

/** Changes a row that is there: false when it isn't. */
export const deskPatch = mutation({
  args: { key: v.string(), email: v.string(), kind: v.string(), ref: v.string(), body: v.string() },
  handler: async (ctx, { key, email, kind, ref, body }) => {
    guard(key);
    const found = await deskRow(ctx, email, kind, ref);
    if (!found) return false;
    // Two connected assistants may read the same open question. Resolve
    // competing answers here, in the transaction that writes the first one.
    if (kind === "ask") {
      const question = JSON.parse(found.body);
      const { answer } = JSON.parse(body);
      if (!answer?.text) return false;
      if (question.answer) return question.answer.text === answer.text;
      body = JSON.stringify({ ...question, answer });
    }
    await ctx.db.patch(found._id, { body });
    return true;
  },
});

export const deskList = query({
  args: { key: v.string(), email: v.string(), kind: v.string(), newest: v.number() },
  handler: async (ctx, { key, email, kind, newest }) => {
    guard(key);
    const rows = await ctx.db.query("hostDesk").withIndex("by_at", (q) => q.eq("email", email).eq("kind", kind)).order("desc").take(newest);
    return rows.reverse().map((row) => row.body);
  },
});

export const deskGet = query({
  args: { key: v.string(), email: v.string(), kind: v.string(), ref: v.string() },
  handler: async (ctx, { key, email, kind, ref }) => {
    guard(key);
    return ((await deskRow(ctx, email, kind, ref))?.body as string | undefined) ?? null;
  },
});

/** Compute a bounded snapshot here so the host sees dates, never proposal
 * contents, draft bodies, signing fields or recipient details. */
export const founderActivity = query({
  args: { key: v.string(), owner: v.string(), since: v.string(), until: v.string() },
  handler: async (ctx, { key, owner, since, until }) => {
    guard(key);
    const [account, draft, review, rows] = await Promise.all([
      ctx.db.query("hostAccounts").withIndex("by_account", q => q.eq("id", owner)).unique(),
      ctx.db.query("hostDrafts").withIndex("by_owner", q => q.eq("owner", owner).gte("createdAt", since).lte("createdAt", until)).first(),
      ctx.db.query("hostProposals").withIndex("by_owner", q => q.eq("owner", owner).eq("status", "waiting").gte("at", since).lte("at", until)).first(),
      ctx.db.query("hostDocs").withIndex("by_owner", q => q.eq("owner", owner).gte("createdAt", since).lte("createdAt", until)).order("desc").take(JOB_SAMPLE + 1),
    ]);
    if (!account) throw new Error("Missing account");
    const links = await ctx.db.query("hostSignInLinks")
      .withIndex("by_email", q => q.eq("email", account.email).lte("createdAt", until)).order("desc").take(20);
    const jobs = rows.map(row => ({ ...row, delivery: row.delivery ? JSON.parse(row.delivery) : undefined }));
    const activity = await deliveryActivity(jobs, since, until, account.email, async id => {
      const event = await ctx.db.query("log").withIndex("by_doc_kind", q => q.eq("docId", id).eq("kind", "signed")).first();
      if (!event) return;
      const { n, fingerprint } = JSON.parse(event.data);
      return { at: event.at, n, fingerprint };
    }, async (id, n) => (await ctx.db.query("versions").withIndex("by_doc", q => q.eq("docId", id).eq("n", n)).unique()) ?? undefined);
    if (draft) activity.draftAt = draft.createdAt;
    if (review) activity.reviewAt = review.at;
    // A wrong code at the attempt limit is also marked used.
    activity.signedIn = links.some(l => l.used && l.expiresAt >= account.createdAt && (l.misses ?? 0) < CODE_TRIES);
    return activity;
  },
});
