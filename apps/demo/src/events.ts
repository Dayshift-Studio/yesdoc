// MCP Events: an assistant asks to be woken when a client does something, and
// gives the address to post to. The address must answer a signed challenge
// before anything is sent there. The host's store delivers (apps/cloud).

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { EVENTS } from "./event-kinds.ts";
import { callbackUrl, postSigned, secretKey, type Callback } from "./event-post.ts";
import { RpcError } from "./rpc.ts";

export type EventSub = {
  id: string;
  /** The account it was made for, and the approval its assistant signed in with. It ends with either. */
  owner: string;
  grant: string;
  name: string;
  docId?: string;
  url: string;
  secret: string;
  expiresAt: string;
};

export interface EventSubs {
  get(id: string): Promise<EventSub | undefined>;
  /** Makes or renews one. False when the account already has `most` others. */
  keep(sub: EventSub, now: string, most: number): Promise<boolean>;
  drop(owner: string, id: string): Promise<void>;
  /** Counts one callback check. False when the account made `most` since then. */
  check(owner: string, at: string, since: string, most: number): Promise<boolean>;
}

export type EventsOptions = {
  subs: EventSubs;
  /** Whether the account has a confirmed email. */
  confirmed: (owner: string) => Promise<boolean>;
  /** Whether the account sent this agreement. */
  sentBy: (owner: string, docId: string) => Promise<boolean>;
  post?: typeof postSigned;
  now?: () => Date;
};

const DAY = 86_400_000;
/** An assistant renews before this runs out, which it can only do while it is still connected. */
const LONGEST = 30 * DAY;
const SHORTEST = 60_000;
export const MOST_SUBS = 50;
export const CHECKS_PER_HOUR = 30;

const invalid = (message: string) => new RpcError(-32602, message);
const unreachable = (reason: string) => new RpcError(-32015, "The callback address could not be confirmed.", { reason });

export function createEvents(options: EventsOptions) {
  const { subs } = options;
  const post = options.post ?? postSigned;
  const now = options.now ?? (() => new Date());

  /** What names a subscription: the account, the event, its filter and the address. */
  function named(params: Record<string, unknown>, owner: string) {
    const name = EVENTS.find((one) => one.name === params.name)?.name;
    if (!name) throw invalid(`There is no event named ${String(params.name)}. events/list has them.`);
    const { document_id, ...other } = (params.arguments ?? {}) as Record<string, unknown>;
    if (Object.keys(other).length || (document_id !== undefined && typeof document_id !== "string")) throw invalid("The only argument is document_id, a string.");
    const docId = document_id === undefined ? undefined : /(?:^|\/d\/)([\w-]{22})(?:[/?#.]|$)/.exec(document_id.trim())?.[1];
    if (document_id !== undefined && !docId) throw invalid("Give document_id as list_documents shows it.");
    const delivery = (params.delivery ?? {}) as Record<string, unknown>;
    if (delivery.mode !== "webhook") throw invalid("Events are delivered by webhook only.");
    const url = callbackUrl(delivery.url);
    if (!url) throw invalid("Give delivery.url as a public https address.");
    const id = "sub_" + createHash("sha256").update(JSON.stringify([owner, name, docId ?? null, url])).digest("hex").slice(0, 32);
    return { id, name, url, secret: delivery.secret, ...(docId ? { docId } : {}) };
  }

  /** The address answers a signed, one-time challenge, or nothing is ever sent to it. */
  async function confirm(to: Callback) {
    const challenge = randomBytes(32).toString("base64url");
    let reply: Awaited<ReturnType<typeof post>>;
    try {
      reply = await post(to, `msg_verification_${randomBytes(12).toString("base64url")}`, JSON.stringify({ type: "verification", challenge }));
    } catch (problem) {
      throw unreachable((problem as Error)?.name === "TimeoutError" || (problem as Error)?.name === "AbortError" ? "timeout" : "unreachable");
    }
    if (reply.status < 200 || reply.status > 299) throw unreachable("http_error");
    let echoed: unknown;
    try {
      echoed = JSON.parse(reply.text)?.challenge;
    } catch {}
    const given = Buffer.from(typeof echoed === "string" ? echoed : ""), wanted = Buffer.from(challenge);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw unreachable("challenge_failed");
  }

  return {
    list: () => ({ events: EVENTS }),

    async subscribe(params: Record<string, unknown>, owner: string, grant?: string) {
      const { secret: given, ...asked } = named(params, owner);
      if (!secretKey(given)) throw invalid("Give delivery.secret as whsec_ and the base64 of 24 to 64 random bytes.");
      const secret = given as string;
      const ttl = params.ttlMs ?? LONGEST;
      if (typeof ttl !== "number" || !(ttl > 0)) throw invalid("Give ttlMs as a number of milliseconds.");
      // Events are about a person's own agreements, so they go only to an assistant signed in as that person.
      if (!grant || !(await options.confirmed(owner))) throw new RpcError(-32024, "Your person needs to connect YesDoc with a confirmed email first.");
      if (asked.docId && !(await options.sentBy(owner, asked.docId))) throw invalid("Your person sent no agreement with that document_id.");
      const at = now();
      const held = await subs.get(asked.id);
      if (!held || held.secret !== secret || held.expiresAt <= at.toISOString()) {
        if (!(await subs.check(owner, at.toISOString(), new Date(at.getTime() - 3_600_000).toISOString(), CHECKS_PER_HOUR)))
          throw new RpcError(-32025, "Too many subscriptions were tried in the last hour. Wait a while.");
        await confirm({ url: asked.url, secret, sub: asked.id });
      }
      const expiresAt = new Date(at.getTime() + Math.min(Math.max(ttl, SHORTEST), LONGEST)).toISOString();
      if (!(await subs.keep({ ...asked, owner, grant, secret, expiresAt }, at.toISOString(), MOST_SUBS)))
        throw new RpcError(-32025, `An account can hold ${MOST_SUBS} subscriptions. End one first.`);
      // Nothing is replayed: what was missed is in inbox.
      return { id: asked.id, refreshBefore: expiresAt, cursor: null, truncated: typeof params.cursor === "string" };
    },

    async unsubscribe(params: Record<string, unknown>, owner: string) {
      await subs.drop(owner, named(params, owner).id);
      return {};
    },
  };
}
