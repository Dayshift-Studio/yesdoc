"use node";
// Posts one event to the callback an assistant gave. In Node, so the address
// can be held to public ones as the connection is made (event-post.ts).
import { internalActionGeneric, makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { postSigned, type Callback } from "../../demo/src/event-post.ts";

type Job = { event: string; at: string; ask?: number; to?: Callback; name?: string };
const claim = makeFunctionReference<"mutation", { id: string; attempt: number }, Job | null>("hooks:begin");
const complete = makeFunctionReference<"mutation">("hooks:finish");

export const deliver = internalActionGeneric({
  args: { id: v.id("hookDeliveries"), attempt: v.number() },
  handler: async (ctx, args) => {
    const job = await ctx.runMutation(claim, args);
    if (!job?.to) return;
    // The same ID on every attempt, so a repeat is dropped. It is also what get_document takes.
    const eventId = "yd_evt_" + args.id;
    const body = { eventId, name: job.name, timestamp: job.at, data: { what: job.event, document_id: eventId, ...(job.ask ? { ask: job.ask } : {}) }, cursor: null };
    let status = 0;
    try {
      ({ status } = await postSigned(job.to, eventId, JSON.stringify(body)));
    } catch {
      // Keep addresses, errors and replies out of logs.
    }
    await ctx.runMutation(complete, { ...args, status });
  },
});
