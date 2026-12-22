// Only deployment operators can configure outbound destinations. The model,
// readers and account data never supply an address, token or routing rule.
import {
  internalActionGeneric, internalMutationGeneric, makeFunctionReference,
  type DataModelFromSchemaDefinition, type GenericMutationCtx, type MutationBuilder,
} from "convex/server";
import { v } from "convex/values";
import type schema from "./schema.ts";

type Model = DataModelFromSchemaDefinition<typeof schema>;
const mutation = internalMutationGeneric as MutationBuilder<Model, "internal">;
const delivery = v.id("hookDeliveries");
const send = makeFunctionReference<"action">("hooks:deliver");
const claim = makeFunctionReference<"mutation">("hooks:begin");
const complete = makeFunctionReference<"mutation">("hooks:finish");
const expire = makeFunctionReference<"mutation">("hooks:forget");
const delays = [60_000, 300_000, 1_800_000, 7_200_000];
const lifetime = 7 * 86400_000;

export function eventFor(kind: string, data: string) {
  switch (kind) {
    case "asked": {
      const ask = JSON.parse(data);
      return ask.signerId || ask.draft ? "change.requested" : "question.received";
    }
    case "ask.withdrawn": return "request.withdrawn";
    case "revised": return "agreement.revised";
    case "change.proposed": return "change.proposed";
    case "signed": return "agreement.signed";
    case "step.paid":
    case "payment.received": return "payment.recorded";
    case "step.refunded": return "payment.refunded";
    // Only what the client did. The sender already knows their own.
    case "term.action": {
      const { side, action, intent } = JSON.parse(data).event;
      if (side !== "signer") return;
      if (action === "notice") return "notice.given";
      const done = { renew: "requested", end: "requested", accept: "approved", decline: "declined", withdraw: "withdrawn" }[action as string];
      return done && `${intent === "renew" ? "renewal" : "early_end"}.${done}`;
    }
    default: return;
  }
}

type Route = { id: string; owner: string; url: string; key: string; events: string[] };
export function routes(raw = process.env.YESDOC_WEBHOOKS): Route[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list) || list.length > 16 || new Set(list.map(r => r.id)).size !== list.length ||
      !list.every(r => typeof r.id === "string" && /^[a-z0-9_-]{1,48}$/i.test(r.id) &&
        typeof r.owner === "string" && r.owner.trim() && r.owner !== "owner" &&
        typeof r.url === "string" && /^https:\/\/[^\s@#\\]+$/i.test(r.url) &&
        typeof r.key === "string" && /^[!-~]{16,}$/.test(r.key) &&
        Array.isArray(r.events) && r.events.length && r.events.every((e: unknown) => typeof e === "string"))) throw Error();
    return list;
  } catch {
    console.error("Invalid YESDOC_WEBHOOKS configuration. Delivery disabled.");
    return [];
  }
}

// The outbox and first scheduled attempt commit with the log entry. Log
// conflicts, failed signatures and idempotent replays never schedule a send.
export async function enqueue(ctx: GenericMutationCtx<Model>, line: { docId: string; kind: string; data: string; at: string }) {
  if (!process.env.YESDOC_WEBHOOKS) return;
  const event = eventFor(line.kind, line.data);
  if (!event) return;
  const targets = routes().filter(r => r.events.includes(event));
  if (!targets.length) return;
  const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", line.docId)).unique();
  if (!doc) return;
  for (const target of targets) {
    if (target.owner !== doc.owner) continue;
    const id = await ctx.db.insert("hookDeliveries", {
      owner: doc.owner, docId: line.docId, route: target.id, event, at: line.at, attempt: 0, state: "queued",
      ...(line.kind === "asked" || line.kind === "ask.withdrawn" ? { ask: JSON.parse(line.data).r } : {}),
    });
    await ctx.scheduler.runAfter(0, send, { id, attempt: 1 });
    await ctx.scheduler.runAfter(lifetime, expire, { id });
  }
}

export const forget = mutation({
  args: { id: delivery },
  handler: async (ctx, { id }) => { await ctx.db.delete(id); },
});

export const begin = mutation({
  args: { id: delivery, attempt: v.number() },
  handler: async (ctx, { id, attempt }) => {
    const job = await ctx.db.get(id);
    if (!job || job.attempt + 1 !== attempt || !["queued", "sending", "retry"].includes(job.state)) return null;
    const doc = await ctx.db.query("hostDocs").withIndex("by_doc", q => q.eq("docId", job.docId)).unique();
    const account = await ctx.db.query("hostAccounts").withIndex("by_account", q => q.eq("id", job.owner)).unique();
    if (attempt > delays.length + 1 || !doc || doc.owner !== job.owner || !account || account.mergedInto ||
        account.email.startsWith("guest:") || Date.now() - job._creationTime >= lifetime ||
        !routes().some(r => r.id === job.route && r.owner === job.owner && r.events.includes(job.event))) {
      await ctx.db.patch(id, { state: "stopped" });
      return null;
    }
    // Reserve recovery before issuing HTTP, so a worker that dies after
    // claiming the job cannot strand it. Acknowledged jobs ignore this wake.
    await ctx.db.patch(id, { state: "sending", attempt });
    await ctx.scheduler.runAfter(delays[attempt - 1] ?? 60_000, send, { id, attempt: attempt + 1 });
    return { route: job.route, owner: job.owner, event: job.event, at: job.at, ...(job.ask ? { ask: job.ask } : {}) };
  },
});

export const finish = mutation({
  args: { id: delivery, attempt: v.number(), status: v.number() },
  handler: async (ctx, { id, attempt, status }) => {
    const job = await ctx.db.get(id);
    if (!job || job.attempt !== attempt || job.state !== "sending") return;
    const transient = !status || status === 408 || status === 429 || status >= 500;
    const state = status >= 200 && status < 300 ? "accepted" : transient && attempt <= delays.length ? "retry" : "failed";
    await ctx.db.patch(id, { state, status });
  },
});

export const deliver = internalActionGeneric({
  args: { id: delivery, attempt: v.number() },
  handler: async (ctx, args) => {
    const job = await ctx.runMutation(claim, args);
    if (!job) return;
    const route = routes().find(r => r.id === job.route && r.owner === job.owner && r.events.includes(job.event));
    let status = 0;
    if (route) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 10_000);
      try {
        const eventId = "yd_evt_" + args.id;
        const response = await fetch(route.url, {
          method: "POST", redirect: "manual", signal: abort.signal,
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + route.key, "Idempotency-Key": eventId },
          body: JSON.stringify({ eventId, event: job.event, occurredAt: job.at, ...(job.ask ? { ask: job.ask } : {}) }),
        });
        status = response.status;
        await response.body?.cancel();
      } catch {
        // Keep remote URLs, errors, headers and response bodies out of logs.
      } finally { clearTimeout(timer); }
    }
    await ctx.runMutation(complete, { ...args, status });
  },
});
