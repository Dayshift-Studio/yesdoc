import { YesdocError, type SealKey } from "@yesdoc/core";
import type { DocIndex } from "@yesdoc/demo/src/docs.ts";
import type { ConvexStore } from "./convex-store.ts";

export type SealPeriod = { start: string; limit: number | null };

/** Until subscriptions exist, an operator grants the benefit by immutable
 * account ID. Never infer entitlement from an email, pilot choice or signer. */
export function sealPolicy(env: NodeJS.ProcessEnv, docs: DocIndex) {
  const start = env.YESDOC_FINAL_SEAL_START?.trim();
  const limitText = env.YESDOC_FINAL_SEAL_LIMIT?.trim();
  const accounts = env.YESDOC_FINAL_SEAL_ACCOUNTS?.trim();
  if (!start && !limitText && !accounts) return;
  if (!start || !Number.isFinite(Date.parse(start)) || new Date(start).toISOString().slice(0, 10) !== start ||
      !limitText || !/^(?:[1-9]\d{0,8}|unlimited)$/.test(limitText) ||
      !accounts || !/^(\*|[a-zA-Z0-9_-]+(,[a-zA-Z0-9_-]+)*)$/.test(accounts))
    throw new Error("Configure the final seal start date, annual allowance and account IDs together.");
  const entitled = new Set(accounts.split(","));
  return {
    period: { start, limit: limitText === "unlimited" ? null : Number(limitText) },
    async useFinalSeal(docId: string) {
      const id = await docs.ownerOf(docId);
      return !!id && (accounts === "*" || entitled.has(id));
    },
  };
}

/** Charge the safety budget before each remote operation, not on download,
 * credential discovery or event commit. A missing answer may still be billable.
 * Unsettled attempts remain visible even if a process dies mid-signature. */
export function meterKey(key: SealKey, store: ConvexStore, period: SealPeriod, warn: (text: string) => Promise<void>): SealKey {
  const { start, limit } = period;
  return {
    async identity(revision) {
      const identity = await key.identity();
      if (!identity.sign) throw new Error("A managed signing key is required for final seals.");
      return {
        certificateChainPem: identity.certificateChainPem,
        async sign(data) {
          if (!revision) throw new Error("Paid signing requires a document revision.");
          const slot = await store.reserveSeal(start, limit, revision).catch(() => {
            console.error("yesdoc.seal.reservation_failed");
            return null;
          });
          if (slot === "changed") throw new YesdocError("seal_in_progress", "This agreement has changed or is already being signed. Refresh the page to see the latest copy.");
          if (!slot) throw new YesdocError("seal_unavailable", "The paid seal allowance is used up, outside its period, or couldn't be checked.");
          let returned = false;
          try {
            const answer = await identity.sign!(data);
            returned = true;
            return answer;
          } finally {
            // Never request a second signature because settlement or email failed.
            await store.finishSeal(slot.id, returned).catch(() => console.error("yesdoc.seal.settlement_failed"));
            if (limit && [0.8, 0.95, 1].some(x => Math.ceil(x * limit) === slot.attempted)) {
              const text = slot.attempted + " of " + limit + " paid seal attempts used for the period starting " + start + " UTC.";
              await warn(text).catch(() => console.error("yesdoc.seal.alert_failed"));
            }
          }
        },
      };
    },
  };
}
